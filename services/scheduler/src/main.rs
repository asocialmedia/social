use anyhow::{Result, ensure};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Request, State},
    http::{HeaderMap, StatusCode as Code, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use common::{number, protected, serve, token};
use contracts::{Task, permutation};
use database::{CLAIM, FINISH};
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
    weight: usize,
    window: coordination::Window,
    until: Mutex<Instant>,
}
struct Pool {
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
        let secret = token(&format!("{name}_API_TOKEN"))?;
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
            let weight = number(&format!("{name}_CAPACITY_{i}"), default, 64)?;
            let key = format!("{name}_API_TOKEN_{i}");
            nodes.push(Node {
                url,
                weight,
                slots: Arc::new(Semaphore::new(weight)),
                window: coordination::Window::new(weight),
                secret: if env::var_os(&key).is_some() {
                    token(&key)?
                } else {
                    secret.clone()
                },
                until: Mutex::new(Instant::now()),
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
            nodes,
            cursor: 0.into(),
            client,
        }))
    }
    fn pick(&self, skip: Option<usize>) -> Option<(usize, OwnedSemaphorePermit)> {
        self.select(skip, None)
    }
    fn select(
        &self,
        skip: Option<usize>,
        affinity: Option<&str>,
    ) -> Option<(usize, OwnedSemaphorePermit)> {
        let start = self.cursor.fetch_add(1, Relaxed) % self.nodes.len();
        let i = (0..self.nodes.len())
            .map(|offset| (offset + start) % self.nodes.len())
            .filter(|&i| {
                Some(i) != skip
                    && self.nodes[i].weight - self.nodes[i].slots.available_permits()
                        < self.nodes[i].window.limit()
                    && *self.nodes[i].until.lock().unwrap() <= Instant::now()
            })
            .min_by_key(|&i| {
                let n = &self.nodes[i];
                let cap = n.window.limit();
                (
                    (n.weight - n.slots.available_permits()) * 1024 / cap,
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
    ) -> Result<Vec<usize>, Code> {
        let mut skip = None;
        for _ in 0..2 {
            let (i, _permit) = self.select(skip, affinity).ok_or(BUSY)?;
            let n = &self.nodes[i];
            let request = self
                .client
                .post(n.url.join("v1/rank").unwrap())
                .bearer_auth(&n.secret)
                .header(header::CONTENT_TYPE, "application/json")
                .body(body.to_vec())
                .timeout(timeout);
            if let Ok(response) = telemetry::remote(request).send().await
                && response.status().is_success()
                && let Ok(bytes) = bounded(response, 8192).await
                && let Ok(order) = serde_json::from_slice::<Vec<usize>>(&bytes)
                && permutation(&order, size)
            {
                n.window.succeeded();
                return Ok(order);
            }
            self.failed(i);
            skip = Some(i);
        }
        Err(BUSY)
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
#[derive(Clone)]
struct Scheduler {
    pool: Arc<Pool>,
    redis: ConnectionManager,
    background: bool,
}
async fn rank(
    State(mut state): State<Scheduler>,
    headers: HeaderMap,
    Json(task): Json<Task>,
) -> Result<Json<Vec<usize>>, Code> {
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
            let result = state
                .pool
                .order(&body, task.rows.len(), timeout, affinity)
                .await;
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
    let data = axum::body::to_bytes(body, 4 * 1024 * 1024)
        .await
        .map_err(|_| Code::PAYLOAD_TOO_LARGE)?;
    let mut skip = None;
    for _ in 0..2 {
        let (i, _permit) = pool.pick(skip).ok_or(BUSY)?;
        let node = &pool.nodes[i];
        let mut url = node.url.clone();
        url.set_path(path);
        url.set_query(parts.uri.query());
        let mut builder = pool
            .client
            .request(parts.method.clone(), url)
            .bearer_auth(&node.secret)
            .timeout(Duration::from_millis(if is_read { 1200 } else { 12500 }))
            .body(data.clone());
        for key in ["content-type", "accept-language", "x-asm-worker-envelope"] {
            if let Some(value) = parts.headers.get(key) {
                builder = builder.header(key, value)
            }
        }
        if let Ok(response) = telemetry::remote(builder).send().await {
            let status = response.status();
            if !status.is_server_error()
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
                pool.nodes[i].window.succeeded();
                return Ok((
                    status,
                    headers,
                    bounded(response, if is_read { 8 * 1024 * 1024 } else { 16384 }).await?,
                )
                    .into_response());
            }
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
        background: false,
        pool: Pool::new("RECSYS")?,
        redis: database::connect(env::var("REDIS_URL")?).await?,
    };
    // Slow regions have an independent deadline and admission budget. They cannot exhaust live slots.
    let mut background = state.clone();
    background.background = true;
    if env::var_os("PREPARE_WORKERS").is_some() {
        background.pool = Pool::new("PREPARE")?;
    }
    let mut routes = protected(
        Router::new()
            .route("/v1/rank", post(rank))
            .layer(DefaultBodyLimit::max(512 * 1024))
            .with_state(state),
        &token("SCHEDULER_API_TOKEN")?,
        32,
        70,
    )
    .merge(protected(
        Router::new()
            .route("/v1/prepare", post(rank))
            .layer(DefaultBodyLimit::max(512 * 1024))
            .with_state(background),
        &token("SCHEDULER_API_TOKEN")?,
        4,
        1150,
    ));
    if env::var_os("CLASSIFIER_WORKERS").is_some() {
        let pool = Pool::new("CLASSIFIER")?;
        let secret = token("SCHEDULER_CLASSIFIER_TOKEN")?;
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
            &token("SCHEDULER_READER_TOKEN")?,
            16,
            1700,
        ));
    }
    serve(routes, 3016, "scheduler").await
}

#[cfg(test)]
mod tests {
    use super::*;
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
            nodes: [2, 4]
                .map(|weight| Node {
                    url: "http://localhost".parse().unwrap(),
                    secret: String::new(),
                    weight,
                    slots: Arc::new(Semaphore::new(weight)),
                    window: coordination::Window::new(weight),
                    until: Mutex::new(Instant::now()),
                })
                .into(),
            cursor: 0.into(),
            client: Client::new(),
        }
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
