#![forbid(unsafe_code)]
use axum::{Extension, Json, Router, extract::DefaultBodyLimit, http::StatusCode, routing::post};
use common::{Permit, number, protected, serve, token};
use contracts::Task;
use ranking::Rank;
async fn rank(
    Extension(permit): Extension<Permit>,
    Json(task): Json<Task>,
) -> Result<Json<Vec<usize>>, StatusCode> {
    if !task.valid() {
        return Err(StatusCode::UNPROCESSABLE_ENTITY);
    }
    let (send, receive) = tokio::sync::oneshot::channel();
    rayon::spawn(move || {
        let _permit = permit;
        if !send.is_closed() {
            let _ = send.send(task.rank());
        }
    });
    receive
        .await
        .map(Json)
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)
}
#[tokio::main(worker_threads = 2)]
async fn main() -> anyhow::Result<()> {
    let threads = number("RECSYS_THREADS", 2, 16)?;
    rayon::ThreadPoolBuilder::new()
        .num_threads(threads)
        .build_global()?;
    serve(
        protected(
            Router::new()
                .route("/v1/rank", post(rank))
                .layer(DefaultBodyLimit::max(512 * 1024)),
            &token("RECSYS_API_TOKEN")?,
            threads * 4,
            500,
        ),
        3015,
        "recsys",
    )
    .await
}
