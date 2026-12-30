mod fair;
use anyhow::{Result, ensure};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Request, State},
    http::{HeaderMap, StatusCode as Code, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use common::{BearerTokens, number, protected, serve, token};
use contracts::{Task, permutation};
use database::{CLAIM, FINISH};
use fair::{Gate, Lane};
use ranking::Rank;
use redis::aio::ConnectionManager;
use reqwest::{Client, Url};
use sha2::{Digest, Sha256};
use std::{
    env,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering::Relaxed},
    },
    time::{Duration, Instant},
};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use uuid::Uuid;

const BUSY: Code = Code::SERVICE_UNAVAILABLE;
struct Node {
    url: Url,
    secret: String,
    slots: Arc<Semaphore>,
    promotion_slot: Arc<Semaphore>,
    weight: usize,
    window: coordination::Window,
    until: Mutex<Instant>,
    latency: AtomicUsize,
}
impl Node {
    fn observed(&self, elapsed: Duration) {
        let sample = elapsed.as_micros().clamp(1, 30_000_000) as usize;
        let _ = self.latency.try_update(Relaxed, Relaxed, |old| {
            Some(if old == 0 {
                sample
            } else {
                (old * 7 + sample) / 8
            })
        });
        self.window.succeeded();
    }
}
struct Pool {
    gate: Arc<Gate>,
    hedge: Semaphore,
    nodes: Vec<Node>,
    cursor: AtomicUsize,
    client: Client,
}
// Only same-swarm services can use HTTP. Rank links terminate pinned encrypted tunnels.
fn private_rank_target(pool: &str, url: &Url) -> bool {
    let Some((name, suffix)) = url.host_str().and_then(|host| host.rsplit_once('-')) else {
        return false;
    };
    matches!(pool, "RECSYS" | "PREPARE")
        && suffix.len() == 6
        && suffix.bytes().all(|b| b.is_ascii_alphanumeric())
        && matches!(
            (name, url.port()),
            ("asm-recsys-beta", Some(3015))
                | ("asm-rank-link-alpha", Some(13015..=13017))
                | ("asm-rank-link-beta", Some(13016..=13017))
        )
}
impl Pool {
    fn new(name: &str) -> Result<Arc<Self>> {
        let default_key = format!("{name}_API_TOKEN");
        let secret = common::token_configured(&default_key)
            .then(|| token(&default_key))
            .transpose()?;
        let mut nodes = Vec::new();
        for (i, item) in env::var(format!("{name}_WORKERS"))?.split(',').enumerate() {
            let url = Url::parse(item.trim()).map_err(|_| anyhow::anyhow!("invalid worker URL"))?;
            let local = matches!(
                url.host_str(),
                Some("localhost" | "127.0.0.1" | "recsys-dev" | "classifier-dev" | "protocols-dev")
            );
            ensure!(
                (url.scheme() == "https"
                    || url.scheme() == "http" && (local || private_rank_target(name, &url)))
                    && url.username().is_empty()
                    && url.password().is_none()
                    && url.query().is_none()
                    && url.fragment().is_none()
                    && url.path() == "/",
                "invalid worker origin"
            );
            let default = match name {
                "CLASSIFIER" => 1,
                "READER" => 4,
                _ => 2,
            };
            let capacity = format!("{name}_CAPACITY_{i}");
            if env::var(&capacity).as_deref() == Ok("0") {
                continue;
            }
            let weight = number(&capacity, default, 64)?;
            let key = format!("{name}_API_TOKEN_{i}");
            nodes.push(Node {
                url,
                weight,
                slots: Arc::new(Semaphore::new(weight)),
                promotion_slot: Arc::new(Semaphore::new(1)),
                window: coordination::Window::new(weight),
                secret: if common::token_configured(&key) {
                    token(&key)?
                } else {
                    secret
                        .clone()
                        .ok_or_else(|| anyhow::anyhow!("missing {key} or {default_key}"))?
                },
                until: Mutex::new(Instant::now()),
                latency: 0.into(),
            });
        }
        ensure!((1..=16).contains(&nodes.len()), "invalid worker count");
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .connect_timeout(Duration::from_millis(500))
            .pool_max_idle_per_host(8)
            .build()?;
        Ok(Arc::new(Self {
            gate: Gate::new(nodes.iter().map(|n| n.weight).sum()),
            hedge: Semaphore::new(1),
            nodes,
            cursor: 0.into(),
            client,
        }))
    }
    fn pick(&self, skip: Option<usize>) -> Option<(usize, OwnedSemaphorePermit)> {
        self.select(skip, None, false)
    }
    // The classifier admits one text batch independently of image inference.
    // Respect node cooldowns without consuming the image lane's permits.
    fn pick_promotion(&self) -> Option<(usize, OwnedSemaphorePermit)> {
        let start = self.cursor.fetch_add(1, Relaxed) % self.nodes.len();
        (0..self.nodes.len()).find_map(|offset| {
            let i = (start + offset) % self.nodes.len();
            let node = &self.nodes[i];
            if *node.until.lock().unwrap() > Instant::now() {
                return None;
            }
            Some((i, node.promotion_slot.clone().try_acquire_owned().ok()?))
        })
    }
    fn select(
        &self,
        skip: Option<usize>,
        affinity: Option<&str>,
        reserve_live: bool,
    ) -> Option<(usize, OwnedSemaphorePermit)> {
        let turn = self.cursor.fetch_add(1, Relaxed);
        let exploring = turn.is_multiple_of(16);
        let start = (if exploring { turn / 16 } else { turn }) % self.nodes.len();
        // With at most sixteen workers scan every eligible target. Bucket latency to preserve affinity.
        let i = (0..self.nodes.len())
            .map(|offset| (offset + start) % self.nodes.len())
            .filter(|&i| {
                Some(i) != skip
                    && self.nodes[i].weight - self.nodes[i].slots.available_permits()
                        < self.nodes[i].window.limit().min(
                            self.nodes[i].weight
                                - usize::from(reserve_live && self.nodes[i].weight > 1),
                        )
                    && *self.nodes[i].until.lock().unwrap() <= Instant::now()
            })
            .min_by_key(|&i| {
                let n = &self.nodes[i];
                let cap = n.window.limit();
                (
                    (n.weight - n.slots.available_permits()) * 1024 / cap,
                    if exploring {
                        0
                    } else {
                        n.latency.load(Relaxed) / 5000
                    },
                    affinity
                        .map(|key| coordination::rendezvous(key, n.url.as_str(), cap).to_bits()),
                )
            })?;
        Some((i, self.nodes[i].slots.clone().try_acquire_owned().ok()?))
    }
    fn failed(&self, i: usize) {
        self.nodes[i].window.failed();
        *self.nodes[i].until.lock().unwrap() = Instant::now() + Duration::from_secs(3);
        tracing::warn!(worker = i, "worker cooling down");
    }
    async fn order(
        &self,
        body: &[u8],
        size: usize,
        timeout: Duration,
        affinity: Option<&str>,
        reserve_live: bool,
        class: Lane,
    ) -> Result<Vec<usize>, Code> {
        let deadline = Instant::now() + timeout;
        let _grant = tokio::time::timeout_at(deadline.into(), self.gate.acquire(class))
            .await
            .map_err(|_| BUSY)?
            .ok_or(BUSY)?;
        let hedge_after = deadline.saturating_duration_since(Instant::now()) / 2;
        let (i, permit) = self.select(None, affinity, reserve_live).ok_or(BUSY)?;
        let attempt = |index: usize, slot: OwnedSemaphorePermit| async move {
            let _permit = slot;
            let sent = Instant::now();
            let remaining = deadline
                .checked_duration_since(sent)
                .filter(|t| *t > Duration::from_millis(1))
                .ok_or(BUSY)?;
            let n = &self.nodes[index];
            let request = self
                .client
                .post(n.url.join("v1/rank").unwrap())
                .bearer_auth(&n.secret)
                .header(header::CONTENT_TYPE, "application/json")
                .body(body.to_vec())
                .timeout(remaining);
            let response = telemetry::remote(request).send().await;
            // Capacity refusal and short live deadlines are pressure signals, not lost links.
            if response
                .as_ref()
                .is_ok_and(|r| r.status() == Code::TOO_MANY_REQUESTS)
                || (timeout <= Duration::from_millis(15)
                    && response.as_ref().is_err_and(reqwest::Error::is_timeout))
            {
                n.window.failed();
                let mut until = n.until.lock().unwrap();
                *until = (*until).max(Instant::now() + Duration::from_millis(10));
                return Err(BUSY);
            }
            if let Ok(response) = response
                && response.status().is_success()
                && let Ok(bytes) = bounded(response, 8192).await
                && let Ok(order) = serde_json::from_slice::<Vec<usize>>(&bytes)
                && permutation(&order, size)
            {
                n.observed(sent.elapsed());
                return Ok(order);
            }
            self.failed(index);
            Err(BUSY)
        };
        let primary = attempt(i, permit);
        tokio::pin!(primary);
        // Only race pure scoring when a second worker has spare capacity.
        tokio::select! {
            result=&mut primary => {
                if result.is_ok() { return result; }
                let (j,slot)=self.select(Some(i),affinity,reserve_live).ok_or(BUSY)?;
                attempt(j,slot).await
            }
            ()=tokio::time::sleep(hedge_after) => {
                let Ok(_budget)=self.hedge.try_acquire() else {return primary.await};
                let Some((j,slot))=self.select(Some(i),affinity,true) else {return primary.await};
                let backup=attempt(j,slot);
                tokio::pin!(backup);
                tokio::select! {
                    r=&mut primary=>if r.is_ok(){r}else{backup.await},
                    r=&mut backup=>if r.is_ok(){r}else{primary.await},
                }
            }
        }
    }
}
async fn bounded(mut response: reqwest::Response, max: usize) -> Result<Vec<u8>, Code> {
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| BUSY)? {
        if data.len() + chunk.len() > max {
            return Err(Code::BAD_GATEWAY);
        }
        data.extend_from_slice(&chunk)
    }
    Ok(data)
}
// Reserve a single CPU slot for a late live worker. Never queue scoring behind
// another request or let a dropped HTTP future release a running job's permit.
struct LiveFallback {
    executor: rayon::ThreadPool,
    slot: Arc<Semaphore>,
}
impl LiveFallback {
    fn new() -> Result<Self> {
        Ok(Self {
            executor: rayon::ThreadPoolBuilder::new().num_threads(1).build()?,
            slot: Arc::new(Semaphore::new(1)),
        })
    }

    async fn score(&self, task: Task, deadline: Instant) -> Result<Vec<usize>, Code> {
        if Instant::now() >= deadline {
            return Err(BUSY);
        }
        let permit = self.slot.clone().try_acquire_owned().map_err(|_| BUSY)?;
        let size = task.rows.len();
        let (send, receive) = tokio::sync::oneshot::channel();
        self.executor.spawn(move || {
            let _permit = permit;
            if !send.is_closed() && Instant::now() < deadline {
                let result = std::panic::catch_unwind(|| task.rank()).map_err(|_| BUSY);
                let _ = send.send(result);
            }
        });
        let order = tokio::time::timeout_at(deadline.into(), receive)
            .await
            .map_err(|_| BUSY)?
            .map_err(|_| BUSY)??;
        if Instant::now() >= deadline || !permutation(&order, size) {
            return Err(BUSY);
        }
        tracing::info!(size, "live ranking recovered locally");
        Ok(order)
    }
}

#[derive(Clone)]
struct Scheduler {
    fallback: Arc<LiveFallback>,
    pool: Arc<Pool>,
    redis: ConnectionManager,
    background: bool,
    shared: bool,
}
async fn rank(
    State(mut state): State<Scheduler>,
    headers: HeaderMap,
    Json(task): Json<Task>,
) -> Result<Json<Vec<usize>>, Code> {
    // Leave time for the lease write and the return trip inside Web's 35 ms budget.
    let live_deadline = Instant::now() + Duration::from_millis(25);
    if !task.valid() {
        return Err(Code::UNPROCESSABLE_ENTITY);
    }
    let body = serde_json::to_vec(&task).map_err(|_| Code::BAD_REQUEST)?;
    let lane = if state.background { "prepare" } else { "live" };
    let key = format!("asm:rank:v2:{lane}:{}", hex::encode(Sha256::digest(&body)));
    let lease = Uuid::new_v4().to_string();
    for delay in [0, 1, 2, 4, 8] {
        if delay > 0 {
            tokio::time::sleep(Duration::from_millis(delay)).await
        }
        let value: String = redis::cmd("EVAL")
            .arg(CLAIM)
            .arg(1)
            .arg(&key)
            .arg(&lease)
            .arg(if state.background { 1500 } else { 250 })
            .query_async(&mut state.redis)
            .await
            .map_err(|_| BUSY)?;
        if value == lease {
            let timeout = Duration::from_millis(if state.background { 500 } else { 15 });
            let affinity = headers
                .get("x-asm-affinity")
                .and_then(|v| v.to_str().ok())
                .filter(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()));
            let class = if !state.background {
                Lane::Interactive
            } else if headers
                .get("x-asm-workload")
                .is_some_and(|v| v == "backfill")
            {
                Lane::Backfill
            } else {
                Lane::Refresh
            };
            let mut result = state
                .pool
                .order(
                    &body,
                    task.rows.len(),
                    timeout,
                    affinity,
                    state.background && state.shared,
                    class,
                )
                .await;
            if !state.background && result.is_err() {
                result = state.fallback.score(task, live_deadline).await;
            }
            let output = result
                .as_ref()
                .ok()
                .and_then(|v| serde_json::to_string(v).ok())
                .unwrap_or_default();
            let _: Result<i32, _> = redis::cmd("EVAL")
                .arg(FINISH)
                .arg(1)
                .arg(&key)
                .arg(&lease)
                .arg(output)
                .query_async(&mut state.redis)
                .await;
            return result.map(Json);
        }
        if value.starts_with('[') {
            let order: Vec<usize> = serde_json::from_str(&value).map_err(|_| BUSY)?;
            return permutation(&order, task.rows.len())
                .then_some(Json(order))
                .ok_or(BUSY);
        }
    }
    Err(BUSY)
}
async fn proxy(State(pool): State<Arc<Pool>>, request: Request) -> Result<Response, Code> {
    let (parts, body) = request.into_parts();
    let path = parts.uri.path().trim_start_matches("/reader");
    let is_read = path == "/v1/worker/read";
    let promotion = path == "/v1/promotion/batch";
    let limit = if promotion {
        contracts::promotion::MAX_BYTES
    } else {
        4 * 1024 * 1024
    };
    let data = axum::body::to_bytes(body, limit)
        .await
        .map_err(|_| Code::PAYLOAD_TOO_LARGE)?;
    let _grant = if is_read || path == "/v1/classify" {
        let lane = if parts
            .headers
            .get("x-asm-workload")
            .is_some_and(|v| v == "backfill")
        {
            Lane::Backfill
        } else {
            Lane::Interactive
        };
        Some(
            tokio::time::timeout(Duration::from_millis(150), pool.gate.acquire(lane))
                .await
                .map_err(|_| BUSY)?
                .ok_or(BUSY)?,
        )
    } else {
        None
    };
    let mut skip = None;
    for _ in 0..2 {
        let sent = Instant::now();
        let (i, _permit) = if promotion {
            pool.pick_promotion()
        } else {
            pool.pick(skip)
        }
        .ok_or(BUSY)?;
        let node = &pool.nodes[i];
        let mut url = node.url.clone();
        url.set_path(path);
        url.set_query(parts.uri.query());
        let mut builder = pool
            .client
            .request(parts.method.clone(), url)
            .bearer_auth(&node.secret)
            .timeout(Duration::from_millis(if is_read {
                1200
            } else if promotion {
                450
            } else {
                12500
            }))
            .body(data.clone());
        for key in ["content-type", "accept-language", "x-asm-worker-envelope"] {
            if let Some(value) = parts.headers.get(key) {
                builder = builder.header(key, value)
            }
        }
        if let Ok(response) = telemetry::remote(builder).send().await {
            let status = response.status();
            // A reader can be healthy while its public origin throttles or requires login.
            // Preserve that response so the coordinator can pause the origin across replicas.
            let upstream_rejection = is_read
                && (status == Code::TOO_MANY_REQUESTS || status == Code::UNAUTHORIZED)
                && response
                    .headers()
                    .get("x-asm-read-worker")
                    .is_some_and(|v| v == "1")
                && response
                    .headers()
                    .get("x-asm-upstream-status")
                    .is_some_and(|v| v == status.as_str());
            if upstream_rejection
                || !status.is_server_error()
                    && status != Code::TOO_MANY_REQUESTS
                    && status != Code::UNAUTHORIZED
            {
                let mut headers = HeaderMap::new();
                for key in [
                    "content-type",
                    "x-asm-upstream-status",
                    "x-asm-read-worker",
                    "x-asm-worker-busy",
                    "retry-after",
                ] {
                    if let Some(value) = response.headers().get(key) {
                        headers.insert(key, value.clone());
                    }
                }
                if path == "/v1/model" {
                    let healthy = pool
                        .nodes
                        .iter()
                        .filter(|n| *n.until.lock().unwrap() <= Instant::now())
                        .count();
                    headers.insert("x-asm-classifier-capacity", healthy.into());
                }
                let data = bounded(response, if is_read { 8 * 1024 * 1024 } else { 16384 }).await?;
                if !promotion && headers.contains_key("x-asm-worker-busy") {
                    node.window.failed();
                } else if !promotion && path != "/v1/model" && status.is_success() {
                    node.observed(sent.elapsed());
                }
                return Ok((status, headers, data).into_response());
            }
        }
        // Text scoring has independent capacity. A rejected background batch
        // must not trip the image-safety circuit breaker.
        if promotion {
            return Err(BUSY);
        }
        pool.failed(i);
        skip = Some(i);
        if parts.method == axum::http::Method::POST {
            break;
        }
    }
    Err(BUSY)
}
#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<()> {
    let state = Scheduler {
        fallback: Arc::new(LiveFallback::new()?),
        background: false,
        shared: true,
        pool: Pool::new("RECSYS")?,
        redis: database::connect(env::var("REDIS_URL")?).await?,
    };
    // Slow regions have an independent deadline and admission budget. They cannot exhaust live slots.
    let mut background = state.clone();
    background.background = true;
    if env::var_os("PREPARE_WORKERS").is_some() {
        background.shared = false;
        background.pool = Pool::new("PREPARE")?;
    }
    let api_tokens = BearerTokens::load("SCHEDULER_API_TOKEN")?;
    let mut routes = protected(
        Router::new()
            .route("/v1/rank", post(rank))
            .layer(DefaultBodyLimit::max(512 * 1024))
            .with_state(state),
        &api_tokens,
        32,
        70,
    )
    .merge(protected(
        Router::new()
            .route("/v1/prepare", post(rank))
            .layer(DefaultBodyLimit::max(512 * 1024))
            .with_state(background),
        &api_tokens,
        4,
        1150,
    ));
    if env::var_os("CLASSIFIER_WORKERS").is_some() {
        let pool = Pool::new("CLASSIFIER")?;
        let secret = BearerTokens::load("SCHEDULER_CLASSIFIER_TOKEN")?;
        routes = routes
            .merge(protected(
                Router::new()
                    .route("/v1/classify", post(proxy))
                    .with_state(pool.clone()),
                &secret,
                12,
                14000,
            ))
            .merge(protected(
                Router::new()
                    .route("/v1/promotion/batch", post(proxy))
                    .with_state(pool.clone()),
                &secret,
                1,
                1000,
            ))
            .merge(protected(
                Router::new()
                    .route("/v1/model", get(proxy))
                    .with_state(pool),
                &secret,
                4,
                850,
            ));
    }
    if env::var_os("READER_WORKERS").is_some() {
        routes = routes.merge(protected(
            Router::new()
                .route("/reader/ready", get(proxy))
                .route("/reader/v1/worker/read", get(proxy))
                .with_state(Pool::new("READER")?),
            &BearerTokens::load("SCHEDULER_READER_TOKEN")?,
            16,
            1700,
        ));
    }
    serve(routes, 3016, "scheduler", env!("CARGO_PKG_VERSION")).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn live_fallback_matches_the_ranker_and_refuses_queued_or_late_work() {
        let fallback = LiveFallback::new().unwrap();
        let task: Task = serde_json::from_str(r#"{"config":{"pageSize":4,"maxSingleAuthorShare":1},"rows":[[0,[],[]],[1,[],[]],[2,[],[]],[3,[],[]]]}"#).unwrap();
        assert!(task.valid());
        let deadline = Instant::now() + Duration::from_secs(2);
        let held = fallback.slot.try_acquire().unwrap();
        assert_eq!(fallback.score(task.clone(), deadline).await, Err(BUSY));
        drop(held);
        assert_eq!(
            fallback.score(task.clone(), Instant::now()).await,
            Err(BUSY)
        );
        assert_eq!(
            fallback.score(task.clone(), deadline).await.unwrap(),
            task.rank()
        );
    }
    #[test]
    fn private_routes_are_scoped_to_ranking_and_exact_service_names() {
        let ok = Url::parse("http://asm-rank-link-beta-abc123:13016").unwrap();
        assert!(private_rank_target("PREPARE", &ok));
        assert!(!private_rank_target("READER", &ok));
        for bad in [
            "http://asm-rank-link-beta-abc123.example.org:13016",
            "http://asm-rank-link-beta-abc123:8080",
            "http://asm-recsys-beta-abc123:3014",
            "http://asm-recsys-temp-abc123:3015",
        ] {
            assert!(!private_rank_target("RECSYS", &bad.parse().unwrap()));
        }
    }
    fn pool() -> Pool {
        Pool {
            gate: Gate::new(6),
            hedge: Semaphore::new(1),
            nodes: [2, 4]
                .map(|weight| Node {
                    url: "http://localhost".parse().unwrap(),
                    secret: String::new(),
                    weight,
                    slots: Arc::new(Semaphore::new(weight)),
                    promotion_slot: Arc::new(Semaphore::new(1)),
                    window: coordination::Window::new(weight),
                    until: Mutex::new(Instant::now()),
                    latency: 0.into(),
                })
                .into(),
            cursor: 0.into(),
            client: Client::new(),
        }
    }
    #[tokio::test]
    async fn admission_and_stalled_worker_share_one_deadline() {
        let mut workers = pool();
        workers.nodes.truncate(1);
        workers.gate = Gate::new(1);
        let held = workers.gate.acquire(Lane::Interactive).await.unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        workers.nodes[0].url = format!("http://{}", listener.local_addr().unwrap())
            .parse()
            .unwrap();
        workers.nodes[0].secret = "test".into();
        let release = async {
            tokio::time::sleep(Duration::from_millis(150)).await;
            drop(held);
        };
        let request = workers.order(
            b"{}",
            2,
            Duration::from_millis(250),
            None,
            false,
            Lane::Interactive,
        );
        let (result, ()) = tokio::time::timeout(Duration::from_millis(365), async {
            tokio::join!(request, release)
        })
        .await
        .unwrap();
        assert_eq!(result, Err(BUSY));
        assert_eq!(workers.nodes[0].window.limit(), 1);
        assert!(workers.pick(None).is_none());
        assert_eq!(workers.nodes[0].slots.available_permits(), 2);
    }
    #[tokio::test]
    async fn busy_ranker_reduces_capacity_and_retries_promptly() {
        let mut workers = pool();
        workers.nodes.truncate(1);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        workers.nodes[0].url = format!("http://{}", listener.local_addr().unwrap())
            .parse()
            .unwrap();
        let app = Router::new().route("/v1/rank", post(|| async { Code::TOO_MANY_REQUESTS }));
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let result = workers
            .order(
                b"{}",
                2,
                Duration::from_millis(250),
                None,
                false,
                Lane::Interactive,
            )
            .await;
        assert_eq!(result, Err(BUSY));
        assert_eq!(workers.nodes[0].window.limit(), 1);
        tokio::time::sleep(Duration::from_millis(25)).await;
        assert!(workers.pick(None).is_some());
    }

    #[tokio::test]
    async fn slow_rank_races_a_spare_worker_and_releases_both_slots() {
        let mut workers = pool();
        for (index, node) in workers.nodes.iter_mut().enumerate() {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            node.url = format!("http://{}", listener.local_addr().unwrap())
                .parse()
                .unwrap();
            node.secret = "test".into();
            let app = Router::new().route(
                "/v1/rank",
                post(move || async move {
                    if index == 0 {
                        tokio::time::sleep(Duration::from_secs(2)).await;
                    }
                    Json(vec![1, 0])
                }),
            );
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        }
        assert_eq!(
            workers
                .order(
                    b"{}",
                    2,
                    Duration::from_millis(250),
                    None,
                    false,
                    Lane::Interactive
                )
                .await
                .unwrap(),
            [1, 0]
        );
        assert_eq!(workers.hedge.available_permits(), 1);
        assert!(
            workers
                .nodes
                .iter()
                .all(|n| n.slots.available_permits() == n.weight)
        );
    }
    #[test]
    fn promotion_slots_respect_cooldown_and_are_independent_of_image_load() {
        let workers = pool();
        workers.failed(0);
        let _images: Vec<_> = (0..4).map(|_| workers.pick(None).unwrap()).collect();
        assert!(workers.pick(None).is_none());
        let (i, slot) = workers.pick_promotion().unwrap();
        assert_eq!(i, 1);
        assert!(workers.pick_promotion().is_none());
        drop(slot);
        assert_eq!(workers.pick_promotion().unwrap().0, 1);
    }
    #[tokio::test]
    async fn background_promotions_do_not_block_image_safety_on_a_single_slot_node() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut workers = pool();
        workers.nodes.truncate(1);
        workers.gate = Gate::new(1);
        let node = &mut workers.nodes[0];
        node.weight = 1;
        node.slots = Arc::new(Semaphore::new(1));
        node.window = coordination::Window::new(1);
        node.url = format!("http://{}", listener.local_addr().unwrap())
            .parse()
            .unwrap();
        node.secret = "classifier-test".into();
        let pool = Arc::new(workers);
        let started = Arc::new(tokio::sync::Notify::new());
        let release = Arc::new(tokio::sync::Notify::new());
        let upstream = Router::new()
            .route("/v1/classify", post(|| async { Code::OK }))
            .route(
                "/v1/promotion/batch",
                post({
                    let started = started.clone();
                    let release = release.clone();
                    move || async move {
                        started.notify_one();
                        release.notified().await;
                        BUSY
                    }
                }),
            );
        let server = tokio::spawn(async move { axum::serve(listener, upstream).await.unwrap() });
        let request = |path| Request::post(path).body(axum::body::Body::empty()).unwrap();
        let pending = tokio::spawn(proxy(State(pool.clone()), request("/v1/promotion/batch")));
        tokio::time::timeout(Duration::from_secs(2), started.notified())
            .await
            .unwrap();
        let image = proxy(State(pool.clone()), request("/v1/classify")).await;
        release.notify_one();
        assert_eq!(pending.await.unwrap().unwrap_err(), BUSY);
        assert_eq!(image.unwrap().status(), Code::OK);
        assert!(pool.pick(None).is_some());
        server.abort();
    }
    #[tokio::test]
    async fn preserves_reader_capacity_envelopes() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut readers = pool();
        readers.nodes.truncate(1);
        readers.nodes[0].url = format!("http://{}", listener.local_addr().unwrap())
            .parse()
            .unwrap();
        readers.nodes[0].secret = "reader-test".into();
        let upstream = Router::new().route(
            "/v1/worker/read",
            get(|| async {
                [
                    ("x-asm-worker-busy", "1"),
                    ("x-asm-upstream-status", "503"),
                    ("x-asm-read-worker", "1"),
                    ("retry-after", "1"),
                    ("set-cookie", "private=1"),
                ]
            }),
        );
        let server = tokio::spawn(async move { axum::serve(listener, upstream).await.unwrap() });
        let request = Request::get("/reader/v1/worker/read")
            .header("x-asm-worker-envelope", "1")
            .body(axum::body::Body::empty())
            .unwrap();
        let response = proxy(State(Arc::new(readers)), request).await.unwrap();
        server.abort();
        assert_eq!(response.status(), Code::OK);
        let headers = response.headers();
        assert_eq!(headers["x-asm-read-worker"], "1");
        assert_eq!(headers["x-asm-upstream-status"], "503");
        assert_eq!(headers["x-asm-worker-busy"], "1");
        assert_eq!(headers["retry-after"], "1");
        assert!(!headers.contains_key("set-cookie"));
    }
    #[tokio::test]
    async fn forwards_origin_throttling_without_penalizing_the_reader() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut readers = pool();
        readers.nodes.truncate(1);
        readers.nodes[0].url = format!("http://{}", listener.local_addr().unwrap())
            .parse()
            .unwrap();
        readers.nodes[0].secret = "reader-test".into();
        let upstream = Router::new().route(
            "/v1/worker/read",
            get(|request: Request| async move {
                assert_eq!(request.headers()["authorization"], "Bearer reader-test");
                assert!(!request.headers().contains_key("cookie"));
                assert_eq!(
                    request.uri().query(),
                    Some("url=https%3A%2F%2Fmastodon.social%2Fapi%2Fv1%2Fstatuses%2F42")
                );
                (
                    Code::TOO_MANY_REQUESTS,
                    [
                        ("x-asm-upstream-status", "429"),
                        ("x-asm-read-worker", "1"),
                        ("retry-after", "300"),
                        ("set-cookie", "private=1"),
                    ],
                )
            }),
        );
        let server = tokio::spawn(async move { axum::serve(listener, upstream).await.unwrap() });
        let request = Request::get(
            "/reader/v1/worker/read?url=https%3A%2F%2Fmastodon.social%2Fapi%2Fv1%2Fstatuses%2F42",
        )
        .header("x-asm-workload", "backfill")
        .header("cookie", "viewer=test")
        .body(axum::body::Body::empty())
        .unwrap();
        let readers = Arc::new(readers);
        let response = proxy(State(readers.clone()), request).await.unwrap();
        server.abort();
        assert_eq!(response.status(), Code::TOO_MANY_REQUESTS);
        assert_eq!(response.headers()["retry-after"], "300");
        assert!(!response.headers().contains_key("set-cookie"));
        assert!(readers.pick(None).is_some());
    }
    #[test]
    fn shared_preparation_preserves_interactive_headroom() {
        let mut p = pool();
        p.nodes.truncate(1);
        let _first = p.select(None, None, true).unwrap();
        assert!(p.select(None, None, true).is_none());
        assert!(p.pick(None).is_some());
    }
    #[test]
    fn exploration_revisits_the_slower_worker() {
        let pool = pool();
        pool.nodes[1].latency.store(100_000, Relaxed);
        for _ in 0..16 {
            assert_eq!(pool.pick(None).unwrap().0, 0);
        }
        assert_eq!(pool.pick(None).unwrap().0, 1);
    }
    #[test]
    fn latency_decays_and_breaks_load_ties() {
        let p = pool();
        p.nodes[0].observed(Duration::from_millis(100));
        p.nodes[0].observed(Duration::from_millis(20));
        assert_eq!(p.nodes[0].latency.load(Relaxed), 90_000);
        p.nodes[1].observed(Duration::from_millis(10));
        p.cursor.store(2, Relaxed);
        assert_eq!(p.pick(None).unwrap().0, 1);
    }
    #[test]
    fn uses_available_capacity_and_reassigns_on_loss() {
        let pool = pool();
        let first = pool.pick(None).unwrap();
        let second = pool.pick(None).unwrap();
        assert_ne!(first.0, second.0);
        assert_eq!(pool.pick(None).unwrap().0, 1);
        pool.failed(1);
        assert_eq!(pool.pick(None).unwrap().0, 0);
        assert!(pool.pick(Some(0)).is_none());
        *pool.nodes[1].until.lock().unwrap() = Instant::now();
        assert_eq!(pool.pick(Some(0)).unwrap().0, 1);
    }
    #[test]
    fn saturation_is_bounded_and_cancel_releases_slots() {
        let p = pool();
        let used: Vec<_> = (0..6).map(|_| p.pick(None).unwrap()).collect();
        assert!(p.pick(None).is_none());
        drop(used);
        assert!(p.pick(None).is_some());
    }
}
