use super::*;
use sha2::{Digest, Sha256};

fn marker(value: &str) -> [u8; 32] {
    Sha256::digest(value.as_bytes()).into()
}

pub fn initialize(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS erased_accounts(digest BLOB PRIMARY KEY NOT NULL);
         CREATE TABLE IF NOT EXISTS retired_prekeys(digest BLOB PRIMARY KEY NOT NULL);
         CREATE INDEX IF NOT EXISTS prekey_device ON prekeys(owner,device);
         CREATE INDEX IF NOT EXISTS prekey_claimant ON prekeys(claimant);
         CREATE INDEX IF NOT EXISTS events_actor ON events(actor);
         CREATE INDEX IF NOT EXISTS inbox_event ON inbox(room,seq);
         CREATE INDEX IF NOT EXISTS grants_event ON download_grants(room,seq);
         CREATE TRIGGER IF NOT EXISTS erase_last_recipient AFTER DELETE ON inbox
         WHEN EXISTS(SELECT 1 FROM events WHERE room=OLD.room AND seq=OLD.seq AND digest IS NULL)
          AND NOT EXISTS(SELECT 1 FROM inbox WHERE room=OLD.room AND seq=OLD.seq)
         BEGIN
             UPDATE events SET actor=NULL WHERE room=OLD.room AND seq=OLD.seq;
             DELETE FROM event_devices WHERE room=OLD.room AND seq=OLD.seq;
         END;",
    )
}

pub fn purge_unclaimed(db: &Connection) -> rusqlite::Result<()> {
    db.execute(
        "DELETE FROM chunks WHERE owner='' AND NOT EXISTS(
           SELECT 1 FROM inbox i WHERE i.room=chunks.room AND i.seq=chunks.seq)
         AND NOT EXISTS(SELECT 1 FROM download_grants g
           WHERE g.room=chunks.room AND g.seq=chunks.seq AND g.expires>unixepoch())",
        [],
    )?;
    Ok(())
}

pub fn erased(db: &Connection, actor: &str) -> rusqlite::Result<bool> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM erased_accounts WHERE digest=?)",
        [marker(actor)],
        |row| row.get(0),
    )
}

pub fn retired(db: &Connection, prekey: &str) -> rusqlite::Result<bool> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM retired_prekeys WHERE digest=?)",
        [marker(prekey)],
        |row| row.get(0),
    )
}

// Releasing a claimed prekey for another sender would violate one-time delivery.
pub fn retire_prekeys(tx: &Connection, owner: &str, device: Option<&str>) -> rusqlite::Result<()> {
    let mut rows = tx.prepare(
        "SELECT prekey FROM prekeys WHERE (owner=?1 AND (?2 IS NULL OR device=?2))
         OR (claimant=?1 AND (?2 IS NULL OR substr(request,1,length(?2)+1)=?2||':'))",
    )?;
    let mut insert = tx.prepare("INSERT OR IGNORE INTO retired_prekeys VALUES(?)")?;
    for key in rows.query_map(params![owner, device], |row| row.get::<_, String>(0))? {
        insert.execute([marker(&key?)])?;
    }
    tx.execute(
        "DELETE FROM prekeys WHERE (owner=?1 AND (?2 IS NULL OR device=?2))
        OR (claimant=?1 AND (?2 IS NULL OR substr(request,1,length(?2)+1)=?2||':'))",
        params![owner, device],
    )?;
    Ok(())
}

pub fn erase(db: &mut Connection, actor: &str) -> rusqlite::Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute(
        "INSERT OR IGNORE INTO erased_accounts VALUES(?)",
        [marker(actor)],
    )?;
    retire_prekeys(&tx, actor, None)?;
    for sql in [
        "DELETE FROM used_proofs WHERE signing_key IN (SELECT signing_key FROM devices WHERE owner=?)",
        "DELETE FROM approvals WHERE owner=?",
        "DELETE FROM devices WHERE owner=?",
        "DELETE FROM download_grants WHERE recipient=?",
        "DELETE FROM inbox WHERE recipient=?",
        "DELETE FROM chunks WHERE owner=? AND (seq IS NULL OR (
          NOT EXISTS(SELECT 1 FROM inbox i WHERE i.room=chunks.room AND i.seq=chunks.seq)
          AND NOT EXISTS(SELECT 1 FROM download_grants g WHERE g.room=chunks.room AND g.seq=chunks.seq AND g.expires>unixepoch())))",
        // Empty IDs are outside the accepted namespace. A committed sequence is unique per room.
        "UPDATE chunks SET owner='',device='',id=CAST(seq AS TEXT) WHERE owner=?",
        // Keep the sender binding while another device still needs to verify its packet.
        "UPDATE events SET digest=NULL WHERE actor=?",
        "DELETE FROM event_devices WHERE (room,seq) IN (SELECT room,seq FROM events e
          WHERE actor=? AND NOT EXISTS(SELECT 1 FROM inbox i WHERE i.room=e.room AND i.seq=e.seq))",
        // Sequence numbers and opaque message IDs remain valid for cursors and cleanup retries.
        "UPDATE events SET actor=NULL WHERE actor=? AND NOT EXISTS(
          SELECT 1 FROM inbox i WHERE i.room=events.room AND i.seq=events.seq)",
    ] {
        tx.execute(sql,[actor])?;
    }
    journal::record(&tx, actor)?;
    tx.commit()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EraseAccount {
    actor: String,
}

pub async fn handle(
    State(store): State<Store>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Result<StatusCode> {
    let tokens = store.erasure.as_ref().ok_or(StatusCode::NOT_FOUND)?;
    let auth = headers
        .get("authorization")
        .ok_or(StatusCode::UNAUTHORIZED)?;
    if !tokens.accepts_header(auth.as_bytes()) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    let EraseAccount { actor } = serde_json::from_slice(&body).map_err(|_| INVALID)?;
    if !valid(&actor) {
        return Err(INVALID);
    }
    tokio::task::spawn_blocking(move || {
        let mut db = store.db.lock().map_err(|_| FAILED)?;
        erase(&mut db, &actor).map_err(|_| FAILED)?;
        Ok(StatusCode::NO_CONTENT)
    })
    .await
    .map_err(|_| FAILED)?
}
