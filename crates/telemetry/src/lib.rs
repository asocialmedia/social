#![forbid(unsafe_code)]
use reqwest::{
    Client, Url,
    header::{HeaderMap, HeaderName, HeaderValue},
};
use serde_json::json;
use std::{
    env,
    sync::atomic::{AtomicU64, Ordering::Relaxed},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

static COMPLETED: AtomicU64 = AtomicU64::new(0);
static REJECTED: AtomicU64 = AtomicU64::new(0);
static FAILED: AtomicU64 = AtomicU64::new(0);
static MICROS: AtomicU64 = AtomicU64::new(0);

pub fn record(status: u16, time: Duration) {
    match status {
        200..=399 => &COMPLETED,
        400..=499 => &REJECTED,
        _ => &FAILED,
    }
    .fetch_add(1, Relaxed);
    MICROS.fetch_add(time.as_micros() as u64, Relaxed);
}
fn destination() -> Option<Url> {
    if env::var("OTEL_SDK_DISABLED").as_deref() == Ok("true") {
        return None;
    }
    let mut url = if let Ok(endpoint) = env::var("OTEL_EXPORTER_OTLP_LOGS_ENDPOINT") {
        Url::parse(&endpoint).ok()?
    } else {
        let endpoint = env::var("OTEL_EXPORTER_OTLP_ENDPOINT").ok()?;
        let mut base = endpoint.trim_end_matches('/').to_owned();
        if !base.ends_with("/v1/logs") {
            if !base.contains("/api/") {
                base.push_str(&format!(
                    "/api/{}",
                    env::var("OPENOBSERVE_ORG").unwrap_or_else(|_| "default".into())
                ))
            }
            base.push_str("/v1/logs");
        }
        Url::parse(&base).ok()?
    };
    url.set_fragment(None);
    matches!(url.scheme(), "http" | "https").then_some(url)
}
pub async fn summaries(service: &'static str) {
    let Ok(client) = Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(3))
        .build()
    else {
        return;
    };
    let destination = destination();
    let name = env::var("OTEL_SERVICE_NAME").unwrap_or_else(|_| service.into());
    let stream =
        env::var("OPENOBSERVE_LOG_STREAM").unwrap_or_else(|_| format!("asm_{service}_logs"));
    let mut headers = HeaderMap::new();
    for pair in env::var("OTEL_EXPORTER_OTLP_HEADERS")
        .unwrap_or_default()
        .split(',')
    {
        if let Some((key, value)) = pair.split_once('=')
            && let (Ok(k), Ok(v)) = (
                HeaderName::from_bytes(key.trim().as_bytes()),
                HeaderValue::from_str(value.trim()),
            )
        {
            headers.insert(k, v);
        }
    }
    loop {
        tokio::time::sleep(Duration::from_secs(30)).await;
        let completed = COMPLETED.swap(0, Relaxed);
        let rejected = REJECTED.swap(0, Relaxed);
        let failed = FAILED.swap(0, Relaxed);
        let time = MICROS.swap(0, Relaxed);
        let count = completed + failed + rejected;
        if count == 0 {
            continue;
        }
        let mean_us = time / count;
        tracing::info!(
            service,
            completed,
            rejected,
            failed,
            mean_us,
            "worker.summary"
        );
        let Some(url) = &destination else { continue };
        let values = [
            ("completed", completed),
            ("rejected", rejected),
            ("failed", failed),
            ("mean_us", mean_us),
        ]
        .map(|(key, value)| json!({"key":key,"value":{"intValue":value.to_string()}}));
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
            .to_string();
        let data = json!({"resourceLogs":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":name}}]},"scopeLogs":[{"scope":{"name":"asm"},"logRecords":[{"timeUnixNano":now,"severityNumber":if failed>0{13}else{9},"severityText":if failed>0{"WARN"}else{"INFO"},"body":{"stringValue":format!("{service}.summary")},"attributes":values}]}]}]});
        let mut req = client
            .post(url.clone())
            .headers(headers.clone())
            .header("stream-name", &stream);
        if let (Ok(user), Ok(password)) = (
            env::var("OPENOBSERVE_USER"),
            env::var("OPENOBSERVE_PASSWORD"),
        ) {
            req = req.basic_auth(user, Some(password));
        }
        if !req
            .json(&data)
            .send()
            .await
            .is_ok_and(|r| r.status().is_success())
        {
            tracing::warn!("summary export failed")
        }
    }
}
