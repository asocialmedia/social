use asm_common::{BearerTokens, protected};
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
        &BearerTokens::new(&"p".repeat(32), None).unwrap(),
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
    let request = client.get(&url).bearer_auth("p".repeat(32)).send();
    let active = tokio::spawn(request);
    tokio::time::timeout(Duration::from_secs(2), signal.notified())
        .await
        .unwrap();
    let rejected = client
        .get(&url)
        .bearer_auth("p".repeat(32))
        .send()
        .await
        .unwrap();
    assert_eq!(rejected.status(), 429);
    assert_eq!(rejected.headers()["retry-after"], "1");
    assert_eq!(active.await.unwrap().unwrap().status(), 408);
    server.abort();
}

#[tokio::test]
async fn rotation_expires_only_the_previous_token() {
    let current = "c".repeat(32);
    let previous = "p".repeat(32);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let route = |path: &str, until: u64| {
        protected(
            Router::new().route(path, get(|| async { "ok" })),
            &BearerTokens::new(&current, Some((&previous, until))).unwrap(),
            1,
            500,
        )
    };
    let app = route("/during", u64::MAX).merge(route("/after", 0));
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let client = Client::new();
    for (path, token, status) in [
        ("during", &current, 200),
        ("during", &previous, 200),
        ("after", &previous, 401),
        ("after", &current, 200),
    ] {
        assert_eq!(
            client
                .get(format!("{base}/{path}"))
                .bearer_auth(token)
                .send()
                .await
                .unwrap()
                .status(),
            status
        );
    }
    server.abort();
}
