use asm_services::protected;
use axum::{Router, routing::get};
use reqwest::Client;
use std::time::Duration;
#[tokio::test]
async fn authentication_backpressure_and_deadlines() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/task", listener.local_addr().unwrap());
    let signal = std::sync::Arc::new(tokio::sync::Notify::new());
    let gate = signal.clone();
    let app = protected(
        Router::new().route(
            "/task",
            get(move || async move {
                gate.notify_one();
                std::future::pending::<()>().await
            }),
        ),
        "private",
        1,
        150,
    );
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let client = Client::new();
    assert_eq!(
        client
            .get(&url)
            .bearer_auth("wrong")
            .send()
            .await
            .unwrap()
            .status(),
        401
    );
    let request = client.get(&url).bearer_auth("private").send();
    let active = tokio::spawn(request);
    tokio::time::timeout(Duration::from_secs(2), signal.notified())
        .await
        .unwrap();
    let rejected = client
        .get(&url)
        .bearer_auth("private")
        .send()
        .await
        .unwrap();
    assert_eq!(rejected.status(), 429);
    assert_eq!(rejected.headers()["retry-after"], "1");
    assert_eq!(active.await.unwrap().unwrap().status(), 408);
    server.abort();
}
