use super::*;

const DENIED: StatusCode = StatusCode::FORBIDDEN;

pub fn initialize(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "
    CREATE TABLE IF NOT EXISTS devices(
        owner TEXT NOT NULL, device TEXT NOT NULL, signing_key TEXT UNIQUE NOT NULL,
        fingerprint TEXT UNIQUE NOT NULL, revoked INTEGER NOT NULL DEFAULT 0,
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
        if !encoded(fingerprint) || fingerprint.len() != 64 {
            return Err(INVALID);
        }
        tx.execute(
            "INSERT OR IGNORE INTO devices(owner,device,signing_key,fingerprint) VALUES(?,?,?,?)",
            params![actor, proof.device, proof.key, fingerprint],
        )
        .map_err(|_| FAILED)?;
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
