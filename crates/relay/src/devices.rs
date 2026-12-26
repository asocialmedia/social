use super::*;

const DENIED: StatusCode = StatusCode::FORBIDDEN;

pub fn initialize(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "
    CREATE TABLE IF NOT EXISTS devices(
        owner TEXT NOT NULL, device TEXT NOT NULL, signing_key TEXT UNIQUE NOT NULL,
        fingerprint TEXT UNIQUE NOT NULL, revoked INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(owner,device));
    CREATE TABLE IF NOT EXISTS approvals(
        owner TEXT NOT NULL, device TEXT NOT NULL, signing_key TEXT NOT NULL,
        fingerprint TEXT NOT NULL, approver TEXT NOT NULL, expires INTEGER NOT NULL,
        PRIMARY KEY(owner,device));
    CREATE TABLE IF NOT EXISTS used_proofs(
        signing_key TEXT NOT NULL, nonce TEXT NOT NULL, received INTEGER NOT NULL,
        PRIMARY KEY(signing_key,nonce));
    CREATE INDEX IF NOT EXISTS proof_expiry ON used_proofs(received);
    CREATE TABLE IF NOT EXISTS event_devices(
        room TEXT, seq INTEGER, device TEXT NOT NULL, PRIMARY KEY(room,seq));",
    )
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Proof {
    pub device: String,
    pub key: String,
    pub nonce: String,
}

pub fn require_active(tx: &Connection, owner: &str, device: &str) -> Result<()> {
    tx.query_row(
        "SELECT 1 FROM devices WHERE owner=? AND device=? AND revoked=0",
        params![owner, device],
        |_| Ok(()),
    )
    .optional()
    .map_err(|_| FAILED)?
    .ok_or(DENIED)
}

pub fn authenticate(tx: &Connection, actor: &str, proof: &Proof, command: &Command) -> Result<()> {
    if !valid(&proof.device) || !valid(&proof.key) || !valid(&proof.nonce) {
        return Err(INVALID);
    }
    if let Command::Enroll { fingerprint } = command {
        if erasure::erased(tx, actor).map_err(|_| FAILED)? {
            return Err(DENIED);
        }
        if !encoded(fingerprint) || fingerprint.len() != 64 {
            return Err(INVALID);
        }
        let inserted = tx
            .execute(
                "INSERT OR IGNORE INTO devices(owner,device,signing_key,fingerprint)
             SELECT ?1,?2,?3,?4 WHERE NOT EXISTS(SELECT 1 FROM devices WHERE owner=?1)
             OR ((SELECT count(*) FROM devices WHERE owner=?1 AND revoked=0)<16
             AND EXISTS(SELECT 1 FROM approvals a JOIN devices d
             ON d.owner=a.owner AND d.device=a.approver AND d.revoked=0
             WHERE a.owner=?1 AND a.device=?2 AND a.signing_key=?3
             AND a.fingerprint=?4 AND a.expires>unixepoch()))",
                params![actor, proof.device, proof.key, fingerprint],
            )
            .map_err(|_| FAILED)?;
        if inserted == 1 {
            journal::record(tx, actor).map_err(|_| FAILED)?;
        }
    }
    let fingerprint=tx.query_row("SELECT fingerprint FROM devices WHERE owner=? AND device=? AND signing_key=? AND revoked=0",
        params![actor,proof.device,proof.key],|r|r.get::<_,String>(0)).optional().map_err(|_|FAILED)?.ok_or(DENIED)?;
    match command {
        Command::Enroll {
            fingerprint: claimed,
        } if claimed != &fingerprint => return Err(DENIED),
        Command::Read { device, .. } | Command::Publish { device, .. }
            if device != &proof.device =>
        {
            return Err(DENIED);
        }
        Command::Claim { owner, device, .. } => require_active(tx, owner, device)?,
        _ => {}
    }
    if matches!(command, Command::Enroll { .. }) {
        tx.execute(
            "DELETE FROM approvals WHERE owner=? AND device=?",
            params![actor, proof.device],
        )
        .map_err(|_| FAILED)?;
    }
    tx.execute(
        "DELETE FROM used_proofs WHERE received < unixepoch()-300",
        [],
    )
    .map_err(|_| FAILED)?;
    let inserted = tx
        .execute(
            "INSERT OR IGNORE INTO used_proofs VALUES(?,?,unixepoch())",
            params![proof.key, proof.nonce],
        )
        .map_err(|_| FAILED)?;
    if inserted != 1 {
        return Err(CONFLICT);
    }
    Ok(())
}

pub fn list(tx: &Connection, owner: &str) -> Result<Value> {
    let mut query=tx.prepare("SELECT device,signing_key,fingerprint FROM devices WHERE owner=? AND revoked=0 ORDER BY device").map_err(|_|FAILED)?;
    let devices = query
        .query_map([owner], |r| {
            Ok(json!({
                "device":r.get::<_,String>(0)?,
                "key":r.get::<_,String>(1)?,
                "fingerprint":r.get::<_,String>(2)?
            }))
        })
        .map_err(|_| FAILED)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|_| FAILED)?;
    Ok(json!({"devices":devices}))
}

pub fn approve(
    tx: &Connection,
    owner: &str,
    approver: &str,
    device: &str,
    key: &str,
    fingerprint: &str,
) -> Result<Value> {
    if !valid(device)
        || !valid(key)
        || !encoded(fingerprint)
        || fingerprint.len() != 64
        || device == approver
    {
        return Err(INVALID);
    }
    tx.execute("DELETE FROM approvals WHERE expires<=unixepoch()", [])
        .map_err(|_| FAILED)?;
    let approved = tx
        .execute(
            "INSERT INTO approvals(owner,device,signing_key,fingerprint,approver,expires)
        SELECT ?1,?2,?3,?4,?5,unixepoch()+300
        WHERE NOT EXISTS(SELECT 1 FROM devices WHERE owner=?1 AND device=?2)
        AND (SELECT count(*) FROM approvals WHERE owner=?1 AND device<>?2)<16
        ON CONFLICT(owner,device) DO UPDATE SET signing_key=excluded.signing_key,
        fingerprint=excluded.fingerprint,approver=excluded.approver,expires=excluded.expires",
            params![owner, device, key, fingerprint, approver],
        )
        .map_err(|_| FAILED)?;
    if approved != 1 {
        return Err(CONFLICT);
    }
    Ok(json!({"ok":true}))
}

pub fn purge_expired(db: &Connection) -> rusqlite::Result<()> {
    db.execute("DELETE FROM approvals WHERE expires<=unixepoch()", [])?;
    db.execute(
        "DELETE FROM used_proofs WHERE received < unixepoch()-300",
        [],
    )?;
    Ok(())
}

fn discard_pending(db: &Connection, owner: &str, device: &str) -> rusqlite::Result<()> {
    erasure::retire_prekeys(db, owner, Some(device))?;
    db.execute(
        "DELETE FROM download_grants WHERE recipient=? AND device=?",
        params![owner, device],
    )?;
    db.execute(
        "DELETE FROM inbox WHERE recipient=? AND device=?",
        params![owner, device],
    )?;
    db.execute(
        "DELETE FROM chunks WHERE owner=? AND device=? AND seq IS NULL",
        params![owner, device],
    )?;
    db.execute(
        "DELETE FROM approvals WHERE owner=? AND approver=?",
        params![owner, device],
    )?;
    Ok(())
}

pub fn reconcile(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE INDEX IF NOT EXISTS inbox_recipient ON inbox(recipient,device);
                      CREATE INDEX IF NOT EXISTS approval_expiry ON approvals(expires);",
    )?;
    let tx = db.unchecked_transaction()?;
    purge_expired(&tx)?;
    {
        let mut revoked = tx.prepare("SELECT owner,device FROM devices WHERE revoked=1")?;
        let mut rows = revoked.query([])?;
        while let Some(row) = rows.next()? {
            discard_pending(&tx, &row.get::<_, String>(0)?, &row.get::<_, String>(1)?)?;
        }
    }
    tx.commit()
}

pub fn revoke(tx: &Connection, actor: &str, device: &str) -> Result<Value> {
    let changed = tx
        .execute(
            "UPDATE devices SET revoked=1 WHERE owner=? AND device=?",
            params![actor, device],
        )
        .map_err(|_| FAILED)?;
    if changed != 1 {
        return Err(StatusCode::NOT_FOUND);
    }
    // Keep committed uploads for other recipients and event digests for sender retries.
    journal::record(tx, actor).map_err(|_| FAILED)?;
    discard_pending(tx, actor, device).map_err(|_| FAILED)?;
    Ok(json!({"ok":true}))
}
