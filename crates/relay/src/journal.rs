use super::*;
use sha2::{Digest, Sha256};

fn enabled(db: &Connection) -> rusqlite::Result<bool> {
    db.table_exists(None, "directory_changes")
}

pub fn initialize(db: &Connection) -> rusqlite::Result<()> {
    let tx = db.unchecked_transaction()?;
    if enabled(&tx)? {
        return Ok(());
    }
    tx.execute_batch(
        "CREATE TABLE directory_changes(
        seq INTEGER PRIMARY KEY, label TEXT NOT NULL, roster TEXT NOT NULL);
        CREATE INDEX directory_by_label ON directory_changes(label,seq);",
    )?;
    {
        let mut statement = tx.prepare("SELECT DISTINCT owner FROM devices ORDER BY owner")?;
        for actor in statement.query_map([], |row| row.get::<_, String>(0))? {
            record(&tx, &actor?)?;
        }
    }
    tx.commit()
}

pub fn record(db: &Connection, actor: &str) -> rusqlite::Result<()> {
    if !enabled(db)? {
        return Ok(());
    }
    let label = hex::encode(Sha256::digest(format!("asm-directory-v1:{actor}")));
    let previous = db
        .query_row(
            "SELECT roster FROM directory_changes WHERE label=? ORDER BY seq DESC LIMIT 1",
            [&label],
            |r| r.get::<_, String>(0),
        )
        .optional()?;
    let mut query=db.prepare("SELECT device,signing_key,fingerprint FROM devices WHERE owner=? AND revoked=0 ORDER BY device")?;
    let rows = query
        .query_map([actor], |row| {
            Ok([row.get::<_, String>(0)?, row.get(1)?, row.get(2)?])
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if rows.is_empty() && previous.is_none() {
        return Ok(());
    }
    let encoded = serde_json::to_vec(&rows)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    let roster = hex::encode(Sha256::digest(encoded));
    if previous.as_ref() != Some(&roster) {
        db.execute(
            "INSERT INTO directory_changes(label,roster) VALUES(?,?)",
            params![label, roster],
        )?;
    }
    Ok(())
}

fn changes(db: &Connection, from: i64) -> rusqlite::Result<Vec<Value>> {
    let mut query = db.prepare(
        "SELECT seq,label,roster FROM directory_changes WHERE seq>=? ORDER BY seq LIMIT 65",
    )?;
    query.query_map([from],|row| Ok(json!({"seq":row.get::<_,i64>(0)?,"label":row.get::<_,String>(1)?,"roster":row.get::<_,String>(2)?})))?.collect()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Cursor {
    from: i64,
}

pub async fn handle(
    State(store): State<Store>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Result<Json<Vec<Value>>> {
    let tokens = store.journal.as_ref().ok_or(StatusCode::NOT_FOUND)?;
    let auth = headers
        .get("authorization")
        .ok_or(StatusCode::UNAUTHORIZED)?;
    if !tokens.accepts_header(auth.as_bytes()) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    let Cursor { from } = serde_json::from_slice(&body).map_err(|_| INVALID)?;
    if from < 1 {
        return Err(INVALID);
    }
    tokio::task::spawn_blocking(move || {
        let db = store.db.lock().map_err(|_| FAILED)?;
        changes(&db, from).map(Json).map_err(|_| FAILED)
    })
    .await
    .map_err(|_| FAILED)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{request, setup};
    #[test]
    fn opt_in_backfill_retries_and_atomic_deletion() {
        let mut db = Connection::open_in_memory().unwrap();
        setup(&mut db);
        assert!(!enabled(&db).unwrap());
        initialize(&db).unwrap();
        initialize(&db).unwrap();
        assert_eq!(changes(&db, 1).unwrap().len(), 4);
        let device = "isolated-private-device";
        execute(
            &mut db,
            request(
                "private-owner",
                device,
                "private-key",
                json!({"op":"enroll","fingerprint":"fd".repeat(32)}),
            ),
        )
        .unwrap();
        execute(
            &mut db,
            request(
                "private-owner",
                device,
                "private-key",
                json!({"op":"enroll","fingerprint":"fd".repeat(32)}),
            ),
        )
        .unwrap();
        let log = changes(&db, 5).unwrap();
        assert_eq!(log.len(), 1);
        assert!(!log[0].to_string().contains("private"));
        assert!(!log[0].to_string().contains(&"fd".repeat(32)));
        db.execute_batch("CREATE TRIGGER refuse BEFORE INSERT ON directory_changes BEGIN SELECT RAISE(ABORT,'full'); END;").unwrap();
        assert!(erasure::erase(&mut db, "private-owner").is_err());
        assert!(devices::require_active(&db, "private-owner", device).is_ok());
        db.execute_batch("DROP TRIGGER refuse").unwrap();
        execute(
            &mut db,
            request(
                "private-owner",
                device,
                "private-key",
                json!({"op":"revoke","device":device}),
            ),
        )
        .unwrap();
        erasure::erase(&mut db, "private-owner").unwrap();
        let log = changes(&db, 5).unwrap();
        assert_eq!(log.len(), 2);
        assert_eq!(log[0]["label"], log[1]["label"]);
        assert_eq!(log[1]["roster"], hex::encode(Sha256::digest(b"[]")));
    }
}
