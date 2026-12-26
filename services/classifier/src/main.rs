use anyhow::{Result, ensure};
use axum::{
    Extension, Json, Router,
    extract::{Request, State},
    http::{StatusCode as Code, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use common::{Permit, error, number, protected, serve, token};
use inference::{AREA, preprocess};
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
    let stats = json!({"maxBatch":s.batch,"inputSize":224,"bytes":13137569,"labels":LABELS,"maxImageBytes":MAX,"threads":s.threads,"queue":{"limit":s.limit,"active":active,"waiting":s.waiting.load(Relaxed)},"completed":s.completed.load(Relaxed),"failed":s.failed.load(Relaxed),"rejected":s.rejected.load(Relaxed)});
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
fn process(mut engine: Engine, rx: Receiver<Job>, weak: std::sync::Weak<Service>) {
    while let Ok(first) = rx.recv() {
        let Some(s) = weak.upgrade() else { break };
        let mut jobs = Vec::with_capacity(s.batch);
        for mut job in std::iter::once(first).chain(rx.try_iter()).take(s.batch) {
            job.waiting.take();
            if job.tx.is_closed() {
                continue;
            }
            let queued = job.start.elapsed().as_secs_f64() * 1000.;
            let decode = Instant::now();
            let offset = jobs.len() * 3 * AREA;
            if preprocess(&job.data, &mut engine.pixels[offset..offset + 3 * AREA]).is_err() {
                s.rejected.fetch_add(1, Relaxed);
                let _ = job
                    .tx
                    .send(error(Code::UNPROCESSABLE_ENTITY, "invalid_image"));
                continue;
            }
            job.data = axum::body::Bytes::new();
            jobs.push((job, queued, decode.elapsed().as_secs_f64() * 1000.));
        }
        if jobs.is_empty() {
            continue;
        }
        s.active.store(jobs.len(), Relaxed);
        let start = Instant::now();
        let mut results = engine.predict(jobs.len()).unwrap_or_default().into_iter();
        let inference = start.elapsed().as_secs_f64() * 1000.;
        s.active.store(0, Relaxed);
        for (job, queued, decode) in jobs {
            let response = if let Some(mut value) = results.next() {
                s.completed.fetch_add(1, Relaxed);
                value["timing"] = json!({"queuedMs":queued,"decodeMs":decode,"inferenceMs":inference,"totalMs":job.start.elapsed().as_secs_f64()*1000.});
                Json(value).into_response()
            } else {
                s.failed.fetch_add(1, Relaxed);
                error(Code::INTERNAL_SERVER_ERROR, "inference_failed")
            };
            let _ = job.tx.send(response);
        }
    }
}
#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<()> {
    let secret = token("CLASSIFIER_API_TOKEN")?;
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
    let batch = number("CLASSIFIER_MAX_BATCH", 1, 4)?.min(limit + 1);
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
        Router::new().route("/v1/model", get(info)),
        &secret,
        8,
        1000,
    ));
    serve(routes.with_state(s), 3014, "classifier").await
}

#[test]
fn verdict_rejects_malformed_probabilities() {
    assert!(verdict(&[f32::NAN, 0., 1.]).is_err());
    assert!(verdict(&[0.1, 0.2, 0.1]).is_err());
    assert_eq!(verdict(&[0.1, 0.2, 0.7]).unwrap()["label"], "SFW");
}
