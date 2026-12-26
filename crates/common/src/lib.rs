use anyhow::{Result, ensure};
use axum::{
    Json, Router,
    extract::{Request, State},
    http::{StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{env, sync::Arc, time::Duration};
use subtle::ConstantTimeEq;
use tokio::sync::Semaphore;

#[global_allocator]
static ALLOCATOR: mimalloc::MiMalloc = mimalloc::MiMalloc;

pub fn number(key: &str, default: usize, max: usize) -> Result<usize> {
    let n = match env::var(key) {
        Ok(value) => value.parse()?,
        Err(env::VarError::NotPresent) => default,
        Err(e) => return Err(e.into()),
    };
    ensure!((1..=max).contains(&n), "invalid {key}");
    Ok(n)
}
pub fn token_configured(key: &str) -> bool {
    env::var_os(key).is_some() || env::var_os(format!("{key}_FILE")).is_some()
}

pub fn token(key: &str) -> Result<String> {
    let file = env::var_os(format!("{key}_FILE"));
    let inline = env::var_os(key);
    let value = match (inline, file) {
        (Some(value), None) => value
            .into_string()
            .map_err(|_| anyhow::anyhow!("invalid {key}"))?,
        (None, Some(path)) => {
            use std::io::Read;
            let mut data = String::new();
            std::fs::File::open(path)?
                .take(515)
                .read_to_string(&mut data)?;
            data.strip_suffix("\r\n")
                .or_else(|| data.strip_suffix('\n'))
                .unwrap_or(&data)
                .to_owned()
        }
        (None, None) => anyhow::bail!("missing {key}"),
        _ => anyhow::bail!("conflicting sources for {key}"),
    };
    validate_token(key, &value)?;
    Ok(value)
}

fn validate_token(key: &str, value: &str) -> Result<()> {
    ensure!(
        (32..=512).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_graphic()),
        "invalid {key}"
    );
    Ok(())
}

#[derive(Clone)]
pub struct BearerTokens {
    current: [u8; 32],
    previous: Option<([u8; 32], u64)>,
}

fn now_seconds() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(u64::MAX, |value| value.as_secs())
}

impl BearerTokens {
    pub fn load(key: &str) -> Result<Self> {
        let previous_key = format!("{key}_PREVIOUS");
        let previous = if token_configured(&previous_key) {
            let until = env::var(format!("{previous_key}_UNTIL"))?.parse::<u64>()?;
            ensure!(
                until <= now_seconds().saturating_add(86400),
                "overlap exceeds one day for {key}"
            );
            Some((token(&previous_key)?, until))
        } else {
            None
        };
        Self::new(
            &token(key)?,
            previous
                .as_ref()
                .map(|(value, until)| (value.as_str(), *until)),
        )
    }

    pub fn new(current: &str, previous: Option<(&str, u64)>) -> Result<Self> {
        validate_token("current token", current)?;
        if let Some((old, _)) = previous {
            validate_token("previous token", old)?;
        }
        let digest = |value: &str| -> [u8; 32] { Sha256::digest(format!("Bearer {value}")).into() };
        Ok(Self {
            current: digest(current),
            previous: previous.map(|(value, until)| (digest(value), until)),
        })
    }

    fn accepts(&self, actual: &[u8; 32]) -> bool {
        let current = self.current.ct_eq(actual);
        if let Some((old, until)) = &self.previous
            && now_seconds() < *until
        {
            return bool::from(current | old.ct_eq(actual));
        }
        bool::from(current)
    }
}
#[derive(Clone)]
struct Guard {
    expected: BearerTokens,
    slots: Arc<Semaphore>,
    timeout: Duration,
}
pub fn error(code: StatusCode, reason: &str) -> Response {
    let mut response = (code, Json(json!({"error":reason}))).into_response();
    if matches!(code.as_u16(), 429 | 503) {
        response
            .headers_mut()
            .insert(header::RETRY_AFTER, "1".parse().unwrap());
    }
    response
}
async fn protect(State(guard): State<Guard>, mut req: Request, next: Next) -> Response {
    let auth = req
        .headers()
        .get(header::AUTHORIZATION)
        .map_or(&[][..], |h| h.as_bytes());
    let actual: [u8; 32] = Sha256::digest(auth).into();
    if !guard.expected.accepts(&actual) {
        return error(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    let Ok(slot) = guard.slots.try_acquire_owned() else {
        return error(StatusCode::TOO_MANY_REQUESTS, "capacity_unavailable");
    };
    let permit = Arc::new(slot);
    req.extensions_mut().insert(permit.clone());
    let mut response = tokio::time::timeout(guard.timeout, next.run(req))
        .await
        .unwrap_or_else(|_| error(StatusCode::REQUEST_TIMEOUT, "request_cancelled"));
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    response
        .headers_mut()
        .insert(header::X_CONTENT_TYPE_OPTIONS, "nosniff".parse().unwrap());
    response
}
pub type Permit = Arc<tokio::sync::OwnedSemaphorePermit>;
pub fn protected<S: Clone + Send + Sync + 'static>(
    routes: Router<S>,
    secret: &BearerTokens,
    capacity: usize,
    ms: usize,
) -> Router<S> {
    let guard = Guard {
        expected: secret.clone(),
        slots: Arc::new(Semaphore::new(capacity)),
        timeout: Duration::from_millis(ms as u64),
    };
    routes.route_layer(middleware::from_fn_with_state(guard, protect))
}
async fn ready() -> Json<serde_json::Value> {
    Json(json!({"status":"ready"}))
}
pub async fn serve(routes: Router, port: usize, service: &'static str) -> Result<()> {
    tracing_subscriber::fmt().json().init();
    let port = number("PORT", port, 65535)?;
    let listener = tokio::net::TcpListener::bind((
        env::var("BIND_ADDRESS").unwrap_or_else(|_| "127.0.0.1".into()),
        port as u16,
    ))
    .await?;
    telemetry::init(service).await;
    tracing::info!(service, port, "ready");
    axum::serve(
        listener,
        routes
            .layer(middleware::from_fn(
                |request: Request, next: Next| async move {
                    let route = match request.uri().path() {
                        "/v1/classify" => "/v1/classify",
                        "/v1/model" => "/v1/model",
                        "/v1/prepare" => "/v1/prepare",
                        "/v1/rank" => "/v1/rank",
                        "/reader/v1/worker/read" => "/reader/v1/worker/read",
                        _ => "other",
                    };
                    let cx = telemetry::begin(
                        route,
                        request
                            .headers()
                            .get("traceparent")
                            .and_then(|v| v.to_str().ok()),
                    );
                    telemetry::REQUEST
                        .scope(cx, async move {
                            let start = std::time::Instant::now();
                            let response = next.run(request).await;
                            telemetry::record(route, response.status().as_u16(), start.elapsed());
                            response
                        })
                        .await
                },
            ))
            .route("/health", get(ready))
            .route("/ready", get(ready)),
    )
    .with_graceful_shutdown(async {
        #[cfg(unix)]
        {
            let mut term =
                tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
                    .expect("signal");
            tokio::select! {_ = term.recv()=>{},_ = tokio::signal::ctrl_c()=>{}}
        }
        #[cfg(not(unix))]
        let _ = tokio::signal::ctrl_c().await;
    })
    .await?;
    telemetry::shutdown(service).await;
    Ok(())
}

pub fn cpu_budget() -> usize {
    std::thread::available_parallelism()
        .map(usize::from)
        .unwrap_or(1)
}
pub fn compute_threads(cores: usize) -> usize {
    (cores / 2).clamp(1, 2)
}
#[test]
fn reserve_capacity_for_other_services() {
    assert_eq!([1, 2, 3, 4, 8].map(compute_threads), [1, 1, 1, 2, 2]);
}
