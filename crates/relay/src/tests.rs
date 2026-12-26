use super::*;

fn call(db: &mut Connection, actor: &str, command: Value) -> Result<Value> {
    execute(
        db,
        serde_json::from_value(json!({"room":"test","actor":actor,"command":command})).unwrap(),
    )
}

#[test]
fn retries_ordering_isolation_and_atomic_failure() {
    let mut db = Connection::open_in_memory().unwrap();
    initialize(&db).unwrap();
    let packet = json!({"recipient":"b","device":"phone","ciphertext":"ac".repeat(150)});
    let mut event = json!({"op":"append","expected":0,"id":"one","packets":[packet,packet]});
    assert_eq!(call(&mut db, "a", event.clone()), Err(INVALID));
    event["packets"] = json!([packet]);
    for _ in 0..2 {
        assert_eq!(call(&mut db, "a", event.clone()).unwrap()["seq"], 1);
    }
    event["packets"][0]["device"] = json!("desktop");
    assert_eq!(call(&mut db, "a", event.clone()), Err(CONFLICT));
    event["id"] = json!("two");
    assert_eq!(call(&mut db, "a", event), Err(CONFLICT));
    let read = json!({"op":"read","device":"phone","after":0});
    assert_eq!(
        call(&mut db, "a", read.clone()).unwrap()["items"],
        json!([])
    );
    assert_eq!(call(&mut db, "b", read).unwrap()["items"][0]["id"], "one");
}

#[test]
fn one_time_prekeys_survive_republication_and_retries() {
    let mut db = Connection::open_in_memory().unwrap();
    initialize(&db).unwrap();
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
    initialize(&Connection::open(&path).unwrap()).unwrap();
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
    assert_eq!(results.iter().filter(|r| **r == Err(CONFLICT)).count(), 7);
    let mut db = Connection::open(&path).unwrap();
    initialize(&db).unwrap();
    let page = call(&mut db, "b", json!({"op":"read","device":"d","after":0})).unwrap();
    assert_eq!(page["items"][0]["seq"], 1);
    drop(db);
    std::fs::remove_file(path).unwrap();
}
