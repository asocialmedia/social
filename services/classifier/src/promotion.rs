use axum::{
    Extension, Json,
    http::StatusCode as Code,
    response::{IntoResponse, Response},
};
use common::{Permit, error};
use contracts::promotion::{Assessment, Batch, Results, VERSION};

pub async fn batch(Extension(permit): Extension<Permit>, Json(batch): Json<Batch>) -> Response {
    if !batch.valid() {
        return error(Code::BAD_REQUEST, "invalid_promotion_batch");
    }
    // Retain the admission slot even if the client times out during scoring.
    let result = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        Results {
            version: VERSION,
            items: batch
                .items
                .iter()
                .map(|item| Assessment {
                    key: item.key,
                    evidence: inference::promotion::assess(item),
                })
                .collect(),
        }
    })
    .await;
    match result {
        Ok(items) => Json(items).into_response(),
        Err(_) => error(Code::SERVICE_UNAVAILABLE, "promotion_unavailable"),
    }
}

#[test]
fn invalid_batches_are_rejected_whole() {
    use serde_json::json;
    let good = json!({"key":0,"text":"copy","card":"title","commentary":false});
    let valid = |value| serde_json::from_value::<Batch>(value).is_ok_and(|batch| batch.valid());
    assert!(valid(json!({"version":1,"items":[good]})));
    assert!(!valid(json!({"version":2,"items":[good]})));
    assert!(!valid(json!({"version":1,"items":[good,good]})));
    assert!(!valid(json!({"version":1,"items":[]})));
    for (field, value) in [
        ("key", json!(32)),
        ("card", json!("x".repeat(1025))),
        ("userId", json!(9)),
        ("text", json!("x".repeat(8193))),
    ] {
        let mut item = good.clone();
        item[field] = value;
        assert!(!valid(json!({"version":1,"items":[item]})));
    }
}
