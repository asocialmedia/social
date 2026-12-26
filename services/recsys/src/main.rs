use axum::{Extension, Json, Router, extract::DefaultBodyLimit, http::StatusCode, routing::post};
use common::{BearerTokens, Permit, number, protected, serve};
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
#[tokio::main(flavor = "current_thread")]
async fn main() -> anyhow::Result<()> {
    let threads = number(
        "RECSYS_THREADS",
        common::compute_threads(common::cpu_budget()),
        16,
    )?
    .min(common::cpu_budget());
    rayon::ThreadPoolBuilder::new()
        .num_threads(threads)
        .build_global()?;
    serve(
        protected(
            Router::new()
                .route("/v1/rank", post(rank))
                .layer(DefaultBodyLimit::max(512 * 1024)),
            &BearerTokens::load("RECSYS_API_TOKEN")?,
            threads * 2,
            500,
        ),
        3015,
        "recsys",
        env!("CARGO_PKG_VERSION"),
    )
    .await
}
