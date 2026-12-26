use super::*;

fn request(actor: &str, device: &str, key: &str, command: Value) -> Request {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static NONCE: AtomicUsize = AtomicUsize::new(0);
    let nonce = NONCE.fetch_add(1, Ordering::Relaxed).to_string();
    serde_json::from_value(json!({"room":"test","actor":actor,"command":command,"proof":{"device":device,"key":key,"nonce":nonce}})).unwrap()
}

fn setup(db: &mut Connection) {
    initialize(db).unwrap();
    for (index, actor) in ["a", "b", "c", "sender"].iter().enumerate() {
        execute(
            db,
            request(
                actor,
                "d",
                actor,
                json!({"op":"enroll","fingerprint":format!("{index:064x}")}),
            ),
        )
        .unwrap();
    }
}

fn call(db: &mut Connection, actor: &str, command: Value) -> Result<Value> {
    execute(db, request(actor, "d", actor, command))
}

#[test]
fn retries_ordering_isolation_and_atomic_failure() {
    let mut db = Connection::open_in_memory().unwrap();
    setup(&mut db);
    let packet = json!({"recipient":"b","device":"d","ciphertext":"ac".repeat(150)});
    let mut event = json!({"op":"append","expected":0,"id":"one","packets":[packet,packet]});
    assert_eq!(call(&mut db, "a", event.clone()), Err(INVALID));
    event["packets"] = json!([packet]);
    for _ in 0..2 {
        assert_eq!(call(&mut db, "a", event.clone()).unwrap()["seq"], 1);
    }
    event["packets"][0]["device"] = json!("desktop");
    assert_eq!(call(&mut db, "a", event.clone()), Err(CONFLICT));
    event["id"] = json!("two");
    assert_eq!(
        call(&mut db, "a", event),
        Err(StatusCode::PRECONDITION_FAILED)
    );
    let read = json!({"op":"read","device":"d","after":0});
    assert_eq!(
        call(&mut db, "a", read.clone()).unwrap()["items"],
        json!([])
    );
    assert_eq!(call(&mut db, "b", read).unwrap()["items"][0]["id"], "one");
}

#[test]
fn one_time_prekeys_survive_republication_and_retries() {
    let mut db = Connection::open_in_memory().unwrap();
    setup(&mut db);
    let publish = json!({"op":"publish","device":"d","prekey":"ab".repeat(32)});
    let claim = json!({"op":"claim","owner":"b","device":"d","id":"try"});
    for _ in 0..2 {
        call(&mut db, "b", publish.clone()).unwrap();
        assert_eq!(
            call(&mut db, "a", claim.clone()).unwrap()["prekey"],
            publish["prekey"]
        );
        assert_eq!(
            call(&mut db, "c", claim.clone()),
            Err(StatusCode::NOT_FOUND)
        );
    }
}

#[test]
fn concurrent_writers_and_restart() {
    let path = std::env::temp_dir().join(format!(
        "asm-test-{}-{}.sqlite",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    setup(&mut Connection::open(&path).unwrap());
    let results = std::thread::scope(|scope| {
        let writers:Vec<_>=(0..8).map(|index|{
            let path=&path;
            scope.spawn(move||{
                let mut db=Connection::open(path).unwrap();
                call(&mut db,"sender",json!({"op":"append","id":index.to_string(),"expected":0,"packets":[{"recipient":"b","device":"d","ciphertext":"01".repeat(64)}]}))
            })
        }).collect();
        writers
            .into_iter()
            .map(|writer| writer.join().unwrap())
            .collect::<Vec<_>>()
    });
    assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
    assert_eq!(
        results
            .iter()
            .filter(|r| **r == Err(StatusCode::PRECONDITION_FAILED))
            .count(),
        7
    );
    let mut db = Connection::open(&path).unwrap();
    initialize(&db).unwrap();
    let page = call(&mut db, "b", json!({"op":"read","device":"d","after":0})).unwrap();
    assert_eq!(page["items"][0]["seq"], 1);
    drop(db);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn ownership_replay_and_revocation_are_enforced() {
    let mut db = Connection::open_in_memory().unwrap();
    setup(&mut db);
    let read = json!({"op":"read","device":"d","after":0});
    let first = request("a", "d", "a", read.clone());
    let mut replay = request("a", "d", "a", read.clone());
    replay.proof.nonce = first.proof.nonce.clone();
    execute(&mut db, first).unwrap();
    assert_eq!(execute(&mut db, replay), Err(CONFLICT));
    assert_eq!(
        execute(&mut db, request("a", "d", "b", read.clone())),
        Err(StatusCode::FORBIDDEN)
    );
    let enroll = json!({"op":"enroll","fingerprint":"ab".repeat(32)});
    assert_eq!(
        execute(
            &mut db,
            request("a", "tablet", "tablet-key", enroll.clone())
        ),
        Err(StatusCode::FORBIDDEN)
    );
    let approve =
        json!({"op":"approve","device":"tablet","key":"tablet-key","fingerprint":"ab".repeat(32)});
    call(&mut db, "a", approve.clone()).unwrap();
    assert_eq!(
        execute(
            &mut db,
            request("a", "tablet", "substitute", enroll.clone())
        ),
        Err(StatusCode::FORBIDDEN)
    );
    db.execute("UPDATE approvals SET expires=0", []).unwrap();
    assert_eq!(
        execute(
            &mut db,
            request("a", "tablet", "tablet-key", enroll.clone())
        ),
        Err(StatusCode::FORBIDDEN)
    );
    call(&mut db, "a", approve).unwrap();
    execute(
        &mut db,
        request("a", "tablet", "tablet-key", enroll.clone()),
    )
    .unwrap();
    assert_eq!(
        execute(&mut db, request("a", "tablet", "tablet-key", read.clone())),
        Err(StatusCode::FORBIDDEN)
    );
    assert_eq!(
        execute(
            &mut db,
            request("b", "tablet", "tablet-key", enroll.clone())
        ),
        Err(StatusCode::FORBIDDEN)
    );
    assert_eq!(
        call(&mut db, "a", json!({"op":"devices","owner":"a"})).unwrap()["devices"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    call(&mut db, "a", json!({"op":"revoke","device":"tablet"})).unwrap();
    assert_eq!(
        execute(&mut db, request("a", "tablet", "tablet-key", enroll)),
        Err(StatusCode::FORBIDDEN)
    );
    assert_eq!(
        call(
            &mut db,
            "b",
            json!({"op":"claim","id":"k","owner":"a","device":"tablet"})
        ),
        Err(StatusCode::FORBIDDEN)
    );
    assert_eq!(
        call(
            &mut db,
            "b",
            json!({"op":"append","id":"x","expected":0,"packets":[{"recipient":"a","device":"tablet","ciphertext":"aa".repeat(16)}]})
        ),
        Err(StatusCode::FORBIDDEN)
    );
}

#[test]
fn revoking_the_approver_cancels_unclaimed_authorizations() {
    let mut db = Connection::open_in_memory().unwrap();
    setup(&mut db);
    call(
        &mut db,
        "a",
        json!({"op":"approve","device":"tablet","key":"tablet-key","fingerprint":"ab".repeat(32)}),
    )
    .unwrap();
    call(&mut db, "a", json!({"op":"revoke","device":"d"})).unwrap();
    let enrollment = json!({"op":"enroll","fingerprint":"ab".repeat(32)});
    for device in ["tablet", "fresh"] {
        assert_eq!(
            execute(
                &mut db,
                request("a", device, "tablet-key", enrollment.clone())
            ),
            Err(StatusCode::FORBIDDEN)
        );
    }
}
