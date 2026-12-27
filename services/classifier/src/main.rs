mod promotion;
use anyhow::{Result, ensure};
use axum::{
    Extension, Json, Router,
    extract::{DefaultBodyLimit, Request, State},
    http::{StatusCode as Code, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use common::{BearerTokens, Permit, error, number, protected, serve};
use inference::{AREA, Preprocessor};
use ort::{session::Session, value::TensorRef};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::sync::mpsc::{Receiver, SyncSender, sync_channel};
use std::{
    env,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering::Relaxed},
    },
    time::Instant,
};
use tokio::sync::oneshot;

const MAX: usize = 4 * 1024 * 1024;
const HASH: &str = "8c28c49d9075f3ad15ebdc2961f02d5b3f99be944815b848b49c9f0e6f3fb689";
const LABELS: [&str; 3] = ["NSFL", "NSFW", "SFW"];

fn model() -> Value {
    json!({"sha256":HASH,"id":"OwenElliott/image-safety-classifier-xs","revision":"54f4560bd9c5ee92d45dc30418a8f8680e80de6d","preprocessing":"rgb-bilinear-stretch-nchw-float32-0-255-v1"})
}
struct Engine {
    session: Session,
    pixels: Vec<f32>,
}
impl Engine {
    fn predict(&mut self, count: usize) -> Result<Vec<Value>> {
        let tensor =
            TensorRef::from_array_view(([count, 3, 224, 224], &self.pixels[..count * 3 * AREA]))?;
        let outputs = self.session.run(ort::inputs![tensor])?;
        let (_, scores) = outputs[0].try_extract_tensor::<f32>()?;
        ensure!(scores.len() == count * 3, "invalid batch");
        scores.as_chunks::<3>().0.iter().map(verdict).collect()
    }
}
fn verdict(scores: &[f32; 3]) -> Result<Value> {
    ensure!(
        scores.iter().all(|s| (0.0..=1.0).contains(s))
            && (scores.iter().sum::<f32>() - 1.).abs() <= 0.001,
        "invalid scores"
    );
    let winner = (1..3).fold(0, |best, i| if scores[i] > scores[best] { i } else { best });
    Ok(
        json!({"label":LABELS[winner],"probabilities":{"NSFL":scores[0],"NSFW":scores[1],"SFW":scores[2]},"model":model()}),
    )
}
struct Service {
    send: SyncSender<Job>,
    active: AtomicUsize,
    batch: usize,
    limit: usize,
    threads: usize,
    waiting: AtomicUsize,
    completed: AtomicUsize,
    reused: AtomicUsize,
    failed: AtomicUsize,
    rejected: AtomicUsize,
}
struct Waiting(Arc<Service>);
impl Drop for Waiting {
    fn drop(&mut self) {
        self.0.waiting.fetch_sub(1, Relaxed);
    }
}
async fn info(State(s): State<Arc<Service>>) -> Json<Value> {
    let mut m = model();
    let active = s.active.load(Relaxed);
    let stats = json!({"maxBatch":s.batch,"inputSize":224,"bytes":13137569,"labels":LABELS,"maxImageBytes":MAX,"threads":s.threads,"queue":{"limit":s.limit,"active":active,"waiting":s.waiting.load(Relaxed)},"reused":s.reused.load(Relaxed),"completed":s.completed.load(Relaxed),"failed":s.failed.load(Relaxed),"rejected":s.rejected.load(Relaxed)});
    m.as_object_mut()
        .unwrap()
        .extend(stats.as_object().unwrap().clone());
    Json(m)
}
async fn classify(
    State(s): State<Arc<Service>>,
    Extension(permit): Extension<Permit>,
    req: Request,
) -> Response {
    let start = Instant::now();
    let mime = req
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next());
    if !matches!(mime, Some("image/jpeg" | "image/png" | "image/webp")) {
        return error(Code::UNSUPPORTED_MEDIA_TYPE, "unsupported_media_type");
    }
    s.waiting.fetch_add(1, Relaxed);
    let waiting = Waiting(s.clone());
    let Ok(data) = axum::body::to_bytes(req.into_body(), MAX).await else {
        return error(Code::PAYLOAD_TOO_LARGE, "image_too_large");
    };
    if data.is_empty() {
        return error(Code::PAYLOAD_TOO_LARGE, "invalid_image_size");
    }
    let (tx, rx) = oneshot::channel();
    let job = Job {
        data,
        waiting: Some(waiting),
        start,
        tx,
        _permit: permit,
    };
    if s.send.try_send(job).is_err() {
        s.rejected.fetch_add(1, Relaxed);
        return error(Code::SERVICE_UNAVAILABLE, "inference_unavailable");
    }
    rx.await
        .unwrap_or_else(|_| error(Code::INTERNAL_SERVER_ERROR, "inference_failed"))
}
struct Job {
    data: axum::body::Bytes,
    waiting: Option<Waiting>,
    start: Instant,
    tx: oneshot::Sender<Response>,
    _permit: Permit,
}
// Each inference thread owns one verified model revision. Cache only validated outputs.
type DigestKey = [u8; 32];
#[derive(Default)]
struct Verdicts {
    values: std::collections::HashMap<DigestKey, Value>,
    order: std::collections::VecDeque<DigestKey>,
}
impl Verdicts {
    fn insert(&mut self, key: DigestKey, value: Value) {
        if self.values.contains_key(&key) {
            return;
        }
        if self.order.len() >= 512
            && let Some(old) = self.order.pop_front()
        {
            self.values.remove(&old);
        }
        self.order.push_back(key);
        self.values.insert(key, value);
    }
}
struct Item {
    key: DigestKey,
    requests: Vec<(Job, f64)>,
    decode: f64,
}
fn process(mut engine: Engine, rx: Receiver<Job>, weak: std::sync::Weak<Service>) {
    let mut cache = Verdicts::default();
    let mut prep = Preprocessor::default();
    while let Ok(first) = rx.recv() {
        let Some(s) = weak.upgrade() else { break };
        let mut jobs: Vec<Item> = Vec::with_capacity(s.batch);
        for mut job in std::iter::once(first).chain(rx.try_iter()).take(s.batch) {
            job.waiting.take();
            if job.tx.is_closed() {
                continue;
            }
            let key: DigestKey = Sha256::digest(&job.data).into();
            let queued = job.start.elapsed().as_secs_f64() * 1000.;
            if let Some(mut value) = cache.values.get(&key).cloned() {
                s.reused.fetch_add(1, Relaxed);
                value["timing"] = json!({"queuedMs":queued,"decodeMs":0,"inferenceMs":0,"totalMs":queued,"cached":true});
                let _ = job.tx.send(Json(value).into_response());
                continue;
            }
            if let Some(item) = jobs.iter_mut().find(|item| item.key == key) {
                job.data = axum::body::Bytes::new();
                item.requests.push((job, queued));
                continue;
            }
            let decode = Instant::now();
            let offset = jobs.len() * 3 * AREA;
            if prep
                .process(&job.data, &mut engine.pixels[offset..offset + 3 * AREA])
                .is_err()
            {
                s.rejected.fetch_add(1, Relaxed);
                let _ = job
                    .tx
                    .send(error(Code::UNPROCESSABLE_ENTITY, "invalid_image"));
                continue;
            }
            job.data = axum::body::Bytes::new();
            jobs.push(Item {
                key,
                requests: vec![(job, queued)],
                decode: decode.elapsed().as_secs_f64() * 1000.,
            });
        }
        if jobs.is_empty() {
            continue;
        }
        s.active.store(jobs.len(), Relaxed);
        let start = Instant::now();
        let mut results = engine.predict(jobs.len()).unwrap_or_default().into_iter();
        let inference = start.elapsed().as_secs_f64() * 1000.;
        s.active.store(0, Relaxed);
        for item in jobs {
            let result = results.next();
            if let Some(value) = &result {
                cache.insert(item.key, value.clone());
                s.completed.fetch_add(1, Relaxed);
                s.reused.fetch_add(item.requests.len() - 1, Relaxed);
            } else {
                s.failed.fetch_add(1, Relaxed);
            }
            for (job, queued) in item.requests {
                let response = if let Some(mut value) = result.clone() {
                    value["timing"] = json!({"queuedMs":queued,"decodeMs":item.decode,"inferenceMs":inference,"totalMs":job.start.elapsed().as_secs_f64()*1000.});
                    Json(value).into_response()
                } else {
                    error(Code::INTERNAL_SERVER_ERROR, "inference_failed")
                };
                let _ = job.tx.send(response);
            }
        }
    }
}
#[test]
fn verdicts_bound_memory_and_require_exact_bytes() {
    let mut cache = Verdicts::default();
    for i in 0u32..513 {
        cache.insert(Sha256::digest(i.to_be_bytes()).into(), json!(i));
    }
    assert_eq!(cache.values.len(), 512);
    assert!(
        !cache
            .values
            .contains_key(&DigestKey::from(Sha256::digest(0u32.to_be_bytes())))
    );
    assert_eq!(
        cache.values[&DigestKey::from(Sha256::digest(512u32.to_be_bytes()))],
        512
    );
}
#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<()> {
    let secret = BearerTokens::load("CLASSIFIER_API_TOKEN")?;
    let limit = number("CLASSIFIER_QUEUE_LIMIT", 8, 16)?;
    let threads = number("CLASSIFIER_THREADS", 1, 2)?.min(common::cpu_budget());
    let timeout = number("CLASSIFIER_REQUEST_TIMEOUT_MS", 15000, 30000)?;
    let data = std::fs::read(
        env::var("CLASSIFIER_MODEL_PATH")
            .unwrap_or_else(|_| "services/classifier/model.onnx".into()),
    )?;
    ensure!(
        data.len() == 13137569 && hex::encode(Sha256::digest(&data)) == HASH,
        "model checksum mismatch"
    );
    let environment = ort::init_from(env::var("ORT_DYLIB_PATH")?)?.build()?;
    let batch = number("CLASSIFIER_MAX_BATCH", 1, 8)?.min(limit + 1);
    let session = Session::builder(&environment)?
        .with_memory_pattern(batch == 1)
        .map_err(|e| anyhow::anyhow!(e.to_string()))?
        .with_intra_threads(threads)
        .map_err(|e| anyhow::anyhow!(e.to_string()))?
        .with_inter_threads(1)
        .map_err(|e| anyhow::anyhow!(e.to_string()))?
        .with_intra_op_spinning(false)
        .map_err(|e| anyhow::anyhow!(e.to_string()))?
        .with_inter_op_spinning(false)
        .map_err(|e| anyhow::anyhow!(e.to_string()))?
        .commit_from_memory(&data)?;
    drop(data);
    ensure!(
        session.inputs().len() == 1 && session.outputs().len() == 1,
        "unexpected graph"
    );
    let (send, rx) = sync_channel(limit + 1);
    let mut engine = Engine {
        session,
        pixels: vec![0.; 3 * AREA * batch],
    };
    engine.predict(batch)?;
    let s = Arc::new(Service {
        send,
        batch,
        active: 0.into(),
        limit,
        threads,
        waiting: 0.into(),
        completed: 0.into(),
        reused: 0.into(),
        failed: 0.into(),
        rejected: 0.into(),
    });
    let weak = Arc::downgrade(&s);
    std::thread::Builder::new()
        .name("classifier-inference".into())
        .spawn(move || process(engine, rx, weak))?;
    let routes = protected(
        Router::new().route("/v1/classify", post(classify)),
        &secret,
        limit + 1,
        timeout,
    )
    .merge(protected(
        Router::new()
            .route("/v1/promotion/batch", post(promotion::batch))
            .layer(DefaultBodyLimit::max(contracts::promotion::MAX_BYTES)),
        &secret,
        1,
        500,
    ))
    .merge(protected(
        Router::new().route("/v1/model", get(info)),
        &secret,
        8,
        1000,
    ));
    serve(
        routes.with_state(s),
        3014,
        "classifier",
        env!("CARGO_PKG_VERSION"),
    )
    .await
}

#[test]
fn verdict_rejects_malformed_probabilities() {
    assert!(verdict(&[f32::NAN, 0., 1.]).is_err());
    assert!(verdict(&[0.1, 0.2, 0.1]).is_err());
    assert_eq!(verdict(&[0.1, 0.2, 0.7]).unwrap()["label"], "SFW");
}
