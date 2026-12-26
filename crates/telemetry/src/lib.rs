use anyhow::{Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use opentelemetry::{
    Context, KeyValue,
    logs::{LogRecord, Logger, LoggerProvider, Severity},
    metrics::{Histogram, MeterProvider},
    propagation::TextMapPropagator,
    trace::{SpanBuilder, SpanKind, Status, TraceContextExt, Tracer, TracerProvider},
};
use opentelemetry_otlp::{
    LogExporter, MetricExporter, Protocol, SpanExporter, WithExportConfig, WithHttpConfig,
};
use opentelemetry_sdk::{
    Resource,
    logs::SdkLoggerProvider,
    metrics::SdkMeterProvider,
    propagation::TraceContextPropagator,
    trace::{Sampler, SdkTracer, SdkTracerProvider},
};
use reqwest::{Url, blocking::Client};
use std::{
    collections::HashMap,
    env,
    sync::{
        OnceLock,
        atomic::{AtomicU64, Ordering::Relaxed},
    },
    time::Duration,
};

static RANKED: AtomicU64 = AtomicU64::new(0);
static COMPLETED: AtomicU64 = AtomicU64::new(0);
static REJECTED: AtomicU64 = AtomicU64::new(0);
static FAILED: AtomicU64 = AtomicU64::new(0);
static MICROS: AtomicU64 = AtomicU64::new(0);
static SDK: OnceLock<Providers> = OnceLock::new();
tokio::task_local! {pub static REQUEST:Context;}
struct Providers {
    logs: SdkLoggerProvider,
    metrics: SdkMeterProvider,
    traces: SdkTracerProvider,
    tracer: SdkTracer,
    duration: Histogram<f64>,
}
fn value(key: &str) -> Option<String> {
    env::var(key).ok().filter(|v| !v.trim().is_empty())
}
fn endpoint(base: &str, org: &str, signal: &str) -> Result<String> {
    let mut url = Url::parse(base)?;
    ensure!(
        matches!(url.scheme(), "https" | "http")
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none(),
        "invalid OTLP URL"
    );
    let mut path = url.path().trim_end_matches('/').to_owned();
    for suffix in ["/v1/logs", "/v1/metrics", "/v1/traces"] {
        if let Some(prefix) = path.strip_suffix(suffix) {
            path = prefix.to_owned();
            break;
        }
    }
    if !org.is_empty() && !path.contains("/api/") {
        path.push_str(&format!("/api/{org}"))
    }
    url.set_path(&format!("{path}/v1/{signal}"));
    Ok(url.into())
}
fn create(service: &'static str, version: &'static str) -> Result<Option<Providers>> {
    if value("OTEL_SDK_DISABLED").as_deref() == Some("true")
        || value("OPENOBSERVE_ENABLED").as_deref() == Some("false")
    {
        return Ok(None);
    }
    let explicit = |signal: &str| {
        value(&format!("OTEL_EXPORTER_OTLP_{signal}_ENDPOINT"))
            .or_else(|| value(&format!("OPENOBSERVE_{signal}_ENDPOINT")))
    };
    let Some(base) = value("OTEL_EXPORTER_OTLP_ENDPOINT")
        .or_else(|| value("OPENOBSERVE_ENDPOINT"))
        .or_else(|| value("ZO_ENDPOINT"))
        .or_else(|| explicit("LOGS"))
        .or_else(|| explicit("METRICS"))
        .or_else(|| explicit("TRACES"))
    else {
        return Ok(None);
    };
    let org = value("OPENOBSERVE_ORG")
        .or_else(|| value("ZO_ORGANIZATION"))
        .unwrap_or_default();
    let name = value("OTEL_SERVICE_NAME").unwrap_or_else(|| service.into());
    let resource = Resource::builder()
        .with_service_name(name)
        .with_attribute(KeyValue::new("service.version", version))
        .with_attributes([
            KeyValue::new(
                "service.instance.id",
                value("OTEL_SERVICE_INSTANCE_ID")
                    .or_else(|| value("HOSTNAME"))
                    .unwrap_or_else(|| service.into()),
            ),
            KeyValue::new(
                "deployment.environment.name",
                value("OTEL_DEPLOYMENT_ENVIRONMENT").unwrap_or_else(|| "production".into()),
            ),
        ])
        .build();
    let client = Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(3))
        .build()?;
    let mut auth = HashMap::new();
    if value("OTEL_EXPORTER_OTLP_HEADERS").is_none()
        && let (Some(user), Some(password)) =
            (value("OPENOBSERVE_USER"), value("OPENOBSERVE_PASSWORD"))
    {
        auth.insert(
            "authorization".to_owned(),
            format!("Basic {}", STANDARD.encode(format!("{user}:{password}"))),
        );
    }
    macro_rules! exporter {
        ($builder:ident,$kind:literal,$stream:literal) => {{
            let mut headers = auth.clone();
            headers.insert(
                "stream-name".to_owned(),
                value(concat!("OPENOBSERVE_", $stream, "_STREAM"))
                    .unwrap_or_else(|| format!("asm_{service}_{}", $kind)),
            );
            let url =
                explicit(&$kind.to_ascii_uppercase()).unwrap_or(endpoint(&base, &org, $kind)?);
            let parsed = Url::parse(&url)?;
            ensure!(
                matches!(parsed.scheme(), "https" | "http")
                    && parsed.username().is_empty()
                    && parsed.password().is_none(),
                "invalid endpoint"
            );
            $builder::builder()
                .with_http()
                .with_http_client(client.clone())
                .with_protocol(Protocol::HttpBinary)
                .with_endpoint(url)
                .with_headers(headers)
                .build()?
        }};
    }
    let logs = exporter!(LogExporter, "logs", "LOG");
    let metrics = exporter!(MetricExporter, "metrics", "METRIC");
    let traces = exporter!(SpanExporter, "traces", "TRACE");
    let ratio = value("OTEL_TRACES_SAMPLER_ARG")
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|r| (0.0..=1.0).contains(r))
        .unwrap_or(0.01);
    let sampler = match value("OTEL_TRACES_SAMPLER").as_deref() {
        Some("always_off") => Sampler::AlwaysOff,
        Some("always_on") => Sampler::AlwaysOn,
        _ => Sampler::ParentBased(Box::new(Sampler::TraceIdRatioBased(ratio))),
    };
    let logs = SdkLoggerProvider::builder()
        .with_resource(resource.clone())
        .with_batch_exporter(logs)
        .build();
    let metrics = SdkMeterProvider::builder()
        .with_resource(resource.clone())
        .with_periodic_exporter(metrics)
        .build();
    let duration = metrics
        .meter("asm.workers")
        .f64_histogram("http.server.request.duration")
        .with_unit("s")
        .with_boundaries(vec![
            0.0005, 0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1., 2., 5.,
        ])
        .build();
    let traces = SdkTracerProvider::builder()
        .with_resource(resource)
        .with_sampler(sampler)
        .with_batch_exporter(traces)
        .build();
    let tracer = traces.tracer("asm.workers");
    Ok(Some(Providers {
        logs,
        metrics,
        traces,
        tracer,
        duration,
    }))
}
pub async fn init(service: &'static str, version: &'static str) {
    match tokio::task::spawn_blocking(move || create(service, version)).await {
        Ok(Ok(Some(sdk))) => {
            let _ = SDK.set(sdk);
        }
        Ok(Ok(None)) => {}
        _ => tracing::warn!("OTLP initialization failed"),
    }
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(30)).await;
            summary(service);
        }
    });
}
pub async fn shutdown(service: &'static str) {
    summary(service);
    if let Some(sdk) = SDK.get() {
        let _ = tokio::task::spawn_blocking(move || {
            let _ = sdk.logs.shutdown();
            let _ = sdk.metrics.shutdown();
            let _ = sdk.traces.shutdown();
        })
        .await;
    }
}
pub fn begin(route: &'static str, parent: Option<&str>) -> Context {
    let Some(sdk) = SDK.get() else {
        return Context::new();
    };
    let upstream = parent
        .filter(|s| s.len() == 55)
        .map(|s| {
            TraceContextPropagator::new()
                .extract(&HashMap::from([("traceparent".to_owned(), s.to_owned())]))
        })
        .unwrap_or_default();
    let span = sdk.tracer.build_with_context(
        SpanBuilder::from_name(route).with_kind(SpanKind::Server),
        &upstream,
    );
    upstream.with_span(span)
}
pub fn remote(builder: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
    let parent = REQUEST
        .try_with(|cx| {
            let span = cx.span();
            let sc = span.span_context();
            sc.is_valid().then(|| {
                format!(
                    "00-{}-{}-{:02x}",
                    sc.trace_id(),
                    sc.span_id(),
                    sc.trace_flags().to_u8()
                )
            })
        })
        .ok()
        .flatten();
    if let Some(v) = parent {
        builder.header("traceparent", v)
    } else {
        builder
    }
}
pub fn record(route: &'static str, status: u16, time: Duration) {
    if route == "/v1/rank" && (200..300).contains(&status) {
        RANKED.fetch_add(1, Relaxed);
    }
    match status {
        200..=399 => &COMPLETED,
        400..=499 => &REJECTED,
        _ => &FAILED,
    }
    .fetch_add(1, Relaxed);
    MICROS.fetch_add(time.as_micros() as u64, Relaxed);
    if let Some(sdk) = SDK.get() {
        let attrs = [
            KeyValue::new("http.route", route),
            KeyValue::new("http.response.status_code", i64::from(status)),
        ];
        sdk.duration.record(time.as_secs_f64(), &attrs);
        REQUEST.with(|cx| {
            let span = cx.span();
            span.set_attributes(attrs);
            if status >= 500 {
                span.set_status(Status::error("worker request failed"));
            }
            span.end();
        });
    }
}
fn summary(service: &str) {
    let completed = COMPLETED.swap(0, Relaxed);
    let rejected = REJECTED.swap(0, Relaxed);
    let failed = FAILED.swap(0, Relaxed);
    let micros = MICROS.swap(0, Relaxed);
    let count = completed + rejected + failed;
    let ranked = RANKED.swap(0, Relaxed);
    let mean_us = micros.checked_div(count).unwrap_or_default();
    let instance = value("OTEL_SERVICE_INSTANCE_ID")
        .or_else(|| value("HOSTNAME"))
        .unwrap_or_else(|| service.into());
    tracing::info!(
        service,
        instance,
        ranked,
        completed,
        rejected,
        failed,
        mean_us,
        "worker.summary"
    );
    if let Some(sdk) = SDK.get() {
        let logger = sdk.logs.logger("asm.workers");
        let mut record = logger.create_log_record();
        record.set_severity_number(if failed > 0 {
            Severity::Warn
        } else {
            Severity::Info
        });
        record.set_body("worker.summary".into());
        record.add_attribute("worker_instance", instance);
        record.add_attribute("ranked", ranked as i64);
        for (k, n) in [
            ("completed", completed),
            ("rejected", rejected),
            ("failed", failed),
            ("mean_us", mean_us),
        ] {
            record.add_attribute(k, n as i64);
        }
        logger.emit(record);
    }
}
#[test]
fn resolves_signal_paths() {
    assert_eq!(
        endpoint("https://collector:4318", "", "metrics").unwrap(),
        "https://collector:4318/v1/metrics"
    );
    assert_eq!(
        endpoint("https://o/api/dev/v1/logs", "dev", "traces").unwrap(),
        "https://o/api/dev/v1/traces"
    );
    assert_eq!(
        endpoint("https://o", "test", "logs").unwrap(),
        "https://o/api/test/v1/logs"
    );
    assert!(endpoint("file:///dev/null", "", "logs").is_err());
}

#[test]
fn summaries_reset_successful_rank_counts_and_allow_idle_intervals() {
    record("/v1/rank", 200, Duration::from_millis(1));
    record("/v1/rank", 503, Duration::from_millis(1));
    record("/v1/prepare", 200, Duration::from_millis(1));
    assert_eq!(RANKED.load(Relaxed), 1);
    summary("test");
    assert_eq!(RANKED.load(Relaxed), 0);
    summary("test");
}
