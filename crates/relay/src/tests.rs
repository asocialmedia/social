use super::*;

pub(super) fn request(actor: &str, device: &str, key: &str, command: Value) -> Request {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static NONCE: AtomicUsize = AtomicUsize::new(0);
    let nonce = NONCE.fetch_add(1, Ordering::Relaxed).to_string();
    serde_json::from_value(json!({"room":"test","actor":actor,"command":command,"proof":{"device":device,"key":key,"nonce":nonce}})).unwrap()
}

pub(super) fn setup(db: &mut Connection) {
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
        Err(StatusCode::PRECONDITION_FAILED)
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

#[test]
fn encrypted_chunks_follow_committed_device_delivery_and_expire() {
    let mut db = Connection::open_in_memory().unwrap();
    setup(&mut db);
    let upload =
        json!({"op":"upload","chunk":{"id":"file1","index":0,"part":"file","data":"AQID"}});
    let read = json!({"op":"download","seq":1,"part":"file","index":0});
    let mut append = json!({"op":"append","id":"file1","expected":0,"packets":[{"recipient":"b","device":"d","ciphertext":"aa".repeat(16)}],"files":{"file":3,"thumbnail":1}});
    for _ in 0..2 {
        call(&mut db, "a", upload.clone()).unwrap();
    }
    let mut substituted = upload.clone();
    substituted["chunk"]["data"] = json!("BAUG");
    assert_eq!(call(&mut db, "a", substituted), Err(CONFLICT));
    assert_eq!(
        call(&mut db, "a", append.clone()),
        Err(StatusCode::PRECONDITION_FAILED)
    );
    assert_eq!(call(&mut db, "b", read.clone()), Err(StatusCode::NOT_FOUND));
    let preview =
        json!({"op":"upload","chunk":{"id":"file1","index":0,"part":"thumbnail","data":"BA"}});
    call(&mut db, "a", preview).unwrap();
    for _ in 0..2 {
        assert_eq!(call(&mut db, "a", append.clone()).unwrap()["seq"], 1);
    }
    append["files"]["file"] = json!(4);
    assert_eq!(call(&mut db, "a", append), Err(CONFLICT));
    assert_eq!(call(&mut db, "a", upload), Err(CONFLICT));
    let clear = json!({"op":"clearDelivered","id":"file1","through":1});
    assert_eq!(call(&mut db, "b", clear).unwrap()["cleared"], 1);
    initialize(&db).unwrap();
    assert_eq!(
        db.query_row(
            "SELECT expires=(SELECT max(expires) FROM chunks) FROM download_grants",
            [],
            |r| r.get::<_, bool>(0)
        ),
        Ok(true)
    );
    assert_eq!(
        files::download(&db, "test", "b", "d", 1, files::Part::Thumbnail, 0).unwrap()["data"],
        "BA"
    );
    for actor in ["a", "b"] {
        assert_eq!(call(&mut db, actor, read.clone()).unwrap()["data"], "AQID");
    }
    assert_eq!(call(&mut db, "c", read.clone()), Err(StatusCode::NOT_FOUND));
    assert_eq!(
        files::download(&db, "test", "b", "other", 1, files::Part::File, 0),
        Err(StatusCode::NOT_FOUND)
    );
    assert_eq!(
        files::download(&db, "other", "b", "d", 1, files::Part::File, 0),
        Err(StatusCode::NOT_FOUND)
    );
    call(&mut db, "b", json!({"op":"revoke","device":"d"})).unwrap();
    assert_eq!(call(&mut db, "b", read.clone()), Err(StatusCode::FORBIDDEN));
    assert_eq!(
        db.query_row("SELECT count(*) FROM download_grants", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
    db.execute("UPDATE chunks SET expires=0", []).unwrap();
    assert_eq!(call(&mut db, "a", read), Err(StatusCode::NOT_FOUND));
    files::purge(&db).unwrap();
    assert_eq!(
        db.query_row("SELECT count(*) FROM chunks", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
}

#[test]
fn invalid_and_oversized_chunks_are_rejected() {
    let mut db = Connection::open_in_memory().unwrap();
    setup(&mut db);
    for (index, bytes) in [
        (0, "A=".to_string()),
        (0, String::new()),
        (0, "A".repeat(699052)),
        (3, "BA".into()),
        (2, "A".repeat(100000)),
    ] {
        assert_eq!(
            call(
                &mut db,
                "a",
                json!({"op":"upload","chunk":{"id":"file1","index":index,"part":"thumbnail","data":bytes}})
            ),
            Err(INVALID)
        );
    }
}

#[test]
fn linked_devices_receive_distinct_packets_and_cannot_claim_their_own_prekey() {
    let mut db = Connection::open_in_memory().unwrap();
    setup(&mut db);
    let fingerprint = "ab".repeat(32);
    call(
        &mut db,
        "a",
        json!({"op":"approve","device":"tablet","key":"tablet-key","fingerprint":fingerprint}),
    )
    .unwrap();
    let tablet = |command| request("a", "tablet", "tablet-key", command);
    execute(
        &mut db,
        tablet(json!({"op":"enroll","fingerprint":fingerprint})),
    )
    .unwrap();
    for data in ["ac", "ad"] {
        execute(
            &mut db,
            tablet(json!({"op":"publish","device":"tablet","prekey":data.repeat(64)})),
        )
        .unwrap();
    }
    let claim = json!({"op":"claim","owner":"a","device":"tablet","id":"start"});
    assert_eq!(execute(&mut db, tablet(claim.clone())), Err(INVALID));
    let claimed = call(&mut db, "a", claim.clone()).unwrap();
    assert_eq!(claimed, call(&mut db, "a", claim.clone()).unwrap());
    assert_ne!(claimed, call(&mut db, "b", claim.clone()).unwrap());
    let mut batch = json!({"op":"append","id":"multi","expected":0,"packets":[
      {"recipient":"b","device":"d","ciphertext":"ab".repeat(32)},
      {"recipient":"a","device":"tablet","ciphertext":"cd".repeat(32)}
    ]});
    call(&mut db, "a", batch.clone()).unwrap();
    let page = execute(
        &mut db,
        tablet(json!({"op":"read","device":"tablet","after":0})),
    )
    .unwrap();
    assert_eq!(page["items"][0]["ciphertext"], "cd".repeat(32));
    assert_eq!(page["items"][0]["senderDevice"], "d");
    call(&mut db, "a", json!({"op":"revoke","device":"tablet"})).unwrap();
    assert_eq!(call(&mut db, "a", claim), Err(StatusCode::FORBIDDEN));
    assert_eq!(call(&mut db, "a", batch.clone()).unwrap()["seq"], 1);
    batch["id"] = json!("after");
    batch["expected"] = json!(1);
    assert_eq!(
        call(&mut db, "a", batch),
        Err(StatusCode::PRECONDITION_FAILED)
    );
    let page = call(&mut db, "b", json!({"op":"read","device":"d","after":0})).unwrap();
    assert_eq!(page["head"], 1);
    assert_eq!(page["items"][0]["ciphertext"], "ab".repeat(32));
}

#[test]
fn revocation_clears_only_undeliverable_copies_and_staged_uploads() {
    for old_database in [false, true] {
        let mut db = Connection::open_in_memory().unwrap();
        setup(&mut db);
        let upload = |id: &str| json!({"op":"upload","chunk":{"part":"file","id":id,"index":0,"data":"AQID"}});
        call(&mut db, "a", upload("sent")).unwrap();
        call(&mut db, "a", upload("draft")).unwrap();
        call(&mut db, "b", upload("draft")).unwrap();
        call(
            &mut db,
            "a",
            json!({"op":"approve","device":"next","key":"new","fingerprint":"ab".repeat(32)}),
        )
        .unwrap();
        call(&mut db,"a",json!({"op":"append","id":"sent","expected":0,"files":{"file":3,"thumbnail":0},"packets":[{"recipient":"b","device":"d","ciphertext":"ab".repeat(32)}]})).unwrap();
        call(&mut db,"b",json!({"op":"append","id":"reply","expected":1,"packets":[{"recipient":"a","device":"d","ciphertext":"cd".repeat(32)}]})).unwrap();
        if old_database {
            db.execute("UPDATE devices SET revoked=1 WHERE owner='a'", [])
                .unwrap();
            initialize(&db).unwrap();
        } else {
            call(&mut db, "a", json!({"op":"revoke","device":"d"})).unwrap();
        }
        let count = |sql: &str| db.query_row(sql, [], |row| row.get::<_, i64>(0)).unwrap();
        assert_eq!(count("SELECT count(*) FROM approvals"), 0);
        assert_eq!(count("SELECT count(*) FROM inbox WHERE recipient='a'"), 0);
        assert_eq!(count("SELECT count(*) FROM inbox WHERE recipient='b'"), 1);
        assert_eq!(
            count("SELECT count(*) FROM chunks WHERE owner='a' AND seq IS NULL"),
            0
        );
        assert_eq!(
            count("SELECT count(*) FROM chunks WHERE owner='b' AND seq IS NULL"),
            1
        );
        assert_eq!(
            call(
                &mut db,
                "b",
                json!({"op":"download","seq":1,"part":"file","index":0})
            )
            .unwrap()["data"],
            "AQID"
        );
    }
}

#[test]
fn idle_cleanup_preserves_live_proofs_and_approvals() {
    let mut db = Connection::open_in_memory().unwrap();
    setup(&mut db);
    let approval = |name: &str| json!({"op":"approve","device":name,"key":"new","fingerprint":"ab".repeat(32)});
    call(&mut db, "a", approval("expired")).unwrap();
    call(&mut db, "a", approval("live")).unwrap();
    db.execute("UPDATE approvals SET expires=0 WHERE device='expired'", [])
        .unwrap();
    db.execute(
        "UPDATE used_proofs SET received=0 WHERE signing_key='a'",
        [],
    )
    .unwrap();
    devices::purge_expired(&db).unwrap();
    assert_eq!(
        db.query_row("SELECT group_concat(device) FROM approvals", [], |row| {
            row.get::<_, String>(0)
        })
        .unwrap(),
        "live"
    );
    assert_eq!(
        db.query_row("SELECT count(*) FROM used_proofs", [], |row| row
            .get::<_, i64>(0))
            .unwrap(),
        3
    );
}

#[test]
fn clear_delivered_is_bound_to_the_signer_room_and_saved_boundary() {
    let mut db = Connection::open_in_memory().unwrap();
    setup(&mut db);
    let mut batch = json!({"op":"append","expected":0,"id":"one","packets":[
        {"recipient":"b","device":"d","ciphertext":"aa".repeat(32)},
        {"recipient":"c","device":"d","ciphertext":"bb".repeat(32)}
    ]});
    call(&mut db, "a", batch.clone()).unwrap();
    let mut other = request("a", "d", "a", batch.clone());
    other.room = "other".into();
    execute(&mut db, other).unwrap();
    let first = batch.clone();
    batch["expected"] = json!(1);
    batch["id"] = json!("two");
    call(&mut db, "a", batch).unwrap();
    let clear = json!({"op":"clearDelivered","through":1,"id":"one"});
    assert_eq!(
        call(
            &mut db,
            "b",
            json!({"op":"clearDelivered","through":2,"id":"one"})
        ),
        Err(StatusCode::PRECONDITION_FAILED)
    );
    assert_eq!(call(&mut db, "b", clear.clone()).unwrap()["cleared"], 1);
    assert_eq!(call(&mut db, "b", clear).unwrap()["cleared"], 0);
    assert_eq!(call(&mut db, "a", first).unwrap()["seq"], 1);
    initialize(&db).unwrap();
    let read = json!({"op":"read","device":"d","after":0});
    let page = call(&mut db, "b", read.clone()).unwrap();
    assert_eq!(page["head"], 2);
    assert_eq!(page["items"].as_array().unwrap().len(), 1);
    assert_eq!(page["items"][0]["id"], "two");
    assert_eq!(
        call(&mut db, "c", read.clone()).unwrap()["items"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let mut sibling = request("b", "d", "b", read);
    sibling.room = "other".into();
    assert_eq!(execute(&mut db, sibling).unwrap()["items"][0]["id"], "one");
}

#[test]
fn erasure_preserves_other_inboxes_and_cursor_continuity() {
    let mut db = Connection::open_in_memory().unwrap();
    setup(&mut db);
    let upload =
        |id: &str| json!({"op":"upload","chunk":{"id":id,"index":0,"part":"file","data":"AQID"}});
    call(&mut db, "a", upload("staged")).unwrap();
    call(&mut db, "a", upload("sent")).unwrap();
    let packet =
        |recipient: &str| json!({"recipient":recipient,"device":"d","ciphertext":"ab".repeat(32)});
    call(&mut db,"a",json!({"op":"append","id":"sent","expected":0,"packets":[packet("b"),packet("c")],"files":{"file":3,"thumbnail":0}})).unwrap();
    call(
        &mut db,
        "c",
        json!({"op":"append","id":"back","expected":1,"packets":[packet("a")]}),
    )
    .unwrap();
    call(
        &mut db,
        "a",
        json!({"op":"approve","device":"next","key":"next-key","fingerprint":"cc".repeat(32)}),
    )
    .unwrap();
    let read = json!({"op":"read","device":"d","after":0});
    let original = call(&mut db, "b", read.clone()).unwrap();
    assert_eq!(original["items"][0]["sender"], "a");
    for _ in 0..2 {
        erasure::erase(&mut db, "a").unwrap();
        initialize(&db).unwrap();
        assert_eq!(call(&mut db, "a", read.clone()), Err(StatusCode::FORBIDDEN));
        assert_eq!(
            call(
                &mut db,
                "a",
                json!({"op":"enroll","fingerprint":"aa".repeat(32)})
            ),
            Err(StatusCode::FORBIDDEN)
        );
        assert_eq!(call(&mut db, "b", read.clone()).unwrap(), original);
        for query in [
            "SELECT count(*) FROM devices WHERE owner='a'",
            "SELECT count(*) FROM approvals WHERE owner='a'",
            "SELECT count(*) FROM used_proofs WHERE signing_key='a'",
            "SELECT count(*) FROM inbox WHERE recipient='a'",
            "SELECT count(*) FROM chunks WHERE owner='a' OR device='d' OR id='sent' OR seq IS NULL",
        ] {
            assert_eq!(db.query_row(query, [], |r| r.get::<_, i64>(0)), Ok(0));
        }
    }
    let clear = json!({"op":"clearDelivered","through":1,"id":"sent"});
    call(&mut db, "b", clear.clone()).unwrap();
    assert_eq!(call(&mut db, "c", read.clone()).unwrap(), original);
    call(&mut db, "c", clear.clone()).unwrap();
    assert_eq!(call(&mut db, "b", clear).unwrap()["cleared"], 0);
    assert_eq!(
        db.query_row(
            "SELECT actor IS NULL AND digest IS NULL FROM events WHERE seq=1",
            [],
            |r| r.get::<_, bool>(0)
        ),
        Ok(true)
    );
    assert_eq!(
        db.query_row("SELECT count(*) FROM event_devices WHERE seq=1", [], |r| {
            r.get::<_, i64>(0)
        }),
        Ok(0)
    );
    let download = json!({"op":"download","seq":1,"part":"file","index":0});
    assert_eq!(
        call(&mut db, "b", download.clone()).unwrap()["data"],
        "AQID"
    );
    erasure::erase(&mut db, "b").unwrap();
    assert_eq!(
        db.query_row(
            "SELECT count(*) FROM download_grants WHERE recipient='b'",
            [],
            |r| r.get::<_, i64>(0)
        ),
        Ok(0)
    );
    erasure::purge_unclaimed(&db).unwrap();
    assert_eq!(call(&mut db, "c", download).unwrap()["data"], "AQID");
    let next = call(
        &mut db,
        "c",
        json!({"op":"append","id":"next","expected":2,"packets":[packet("sender")]}),
    )
    .unwrap();
    assert_eq!(next["seq"], 3);
    erasure::erase(&mut db, "c").unwrap();
    erasure::purge_unclaimed(&db).unwrap();
    assert_eq!(
        db.query_row("SELECT count(*) FROM chunks", [], |r| r.get::<_, i64>(0)),
        Ok(0)
    );
}

#[test]
fn erased_and_revoked_prekeys_cannot_be_republished_or_claimed() {
    for erase in [false, true] {
        let mut db = Connection::open_in_memory().unwrap();
        setup(&mut db);
        let publish = |key: &str| json!({"op":"publish","device":"d","prekey":key.repeat(32)});
        call(&mut db, "a", publish("aa")).unwrap();
        call(&mut db, "b", publish("bb")).unwrap();
        let claim = json!({"op":"claim","owner":"b","device":"d","id":"try"});
        call(&mut db, "a", claim.clone()).unwrap();
        if erase {
            erasure::erase(&mut db, "a").unwrap();
        } else {
            call(&mut db, "a", json!({"op":"revoke","device":"d"})).unwrap();
        }
        assert_eq!(
            db.query_row("SELECT count(*) FROM prekeys", [], |r| r.get::<_, i64>(0)),
            Ok(0)
        );
        for key in ["aa", "bb"] {
            assert_eq!(call(&mut db, "b", publish(key)), Err(CONFLICT));
        }
        assert_eq!(
            call(&mut db, "c", claim.clone()),
            Err(StatusCode::NOT_FOUND)
        );
        call(&mut db, "b", publish("cc")).unwrap();
        assert_eq!(
            call(&mut db, "c", claim).unwrap()["prekey"],
            "cc".repeat(32)
        );
    }
}

#[test]
fn interrupted_erasure_rolls_back_every_change() {
    let mut db = Connection::open_in_memory().unwrap();
    setup(&mut db);
    db.execute_batch(
        "CREATE TRIGGER stop BEFORE DELETE ON devices BEGIN SELECT raise(ABORT,'busy'); END;",
    )
    .unwrap();
    assert!(erasure::erase(&mut db, "a").is_err());
    assert!(!erasure::erased(&db, "a").unwrap());
    assert!(devices::require_active(&db, "a", "d").is_ok());
    db.execute_batch("DROP TRIGGER stop").unwrap();
    erasure::erase(&mut db, "a").unwrap();
    assert!(erasure::erased(&db, "a").unwrap());
}
