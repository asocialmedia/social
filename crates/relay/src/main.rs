mod devices;
mod erasure;
mod files;
mod journal;
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode},
    routing::post,
};
use credentials::BearerTokens;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};

type Result<T> = std::result::Result<T, StatusCode>;
const INVALID: StatusCode = StatusCode::BAD_REQUEST;
const FAILED: StatusCode = StatusCode::SERVICE_UNAVAILABLE;
const CONFLICT: StatusCode = StatusCode::CONFLICT;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    room: String,
    actor: String,
    proof: devices::Proof,
    command: Command,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
enum Command {
    Upload {
        chunk: files::Chunk,
    },
    Download {
        seq: i64,
        part: files::Part,
        index: usize,
    },
    Approve {
        device: String,
        key: String,
        fingerprint: String,
    },
    Enroll {
        fingerprint: String,
    },
    Revoke {
        device: String,
    },
    Devices {
        owner: String,
    },
    Append {
        id: String,
        expected: i64,
        packets: Vec<Packet>,
        files: Option<files::Sizes>,
    },
    ClearDelivered {
        through: i64,
        id: String,
    },
    Read {
        after: i64,
        device: String,
    },
    Publish {
        device: String,
        prekey: String,
    },
    Claim {
        owner: String,
        device: String,
        id: String,
    },
}

#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct Packet {
    recipient: String,
    device: String,
    ciphertext: String,
}

fn valid(s: &str) -> bool {
    (1..=128).contains(&s.len())
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
}
fn encoded(s: &str) -> bool {
    (32..=262144).contains(&s.len())
        && s.len().is_multiple_of(2)
        && s.bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

fn initialize(db: &Connection) -> rusqlite::Result<()> {
    devices::initialize(db)?;
    files::initialize(db)?;
    db.execute_batch(
        "
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS events(
        room TEXT, seq INTEGER, actor TEXT, id TEXT, digest TEXT,
        PRIMARY KEY(room,seq), UNIQUE(room,actor,id));
    CREATE TABLE IF NOT EXISTS inbox(
        room TEXT, recipient TEXT, device TEXT, seq INTEGER, ciphertext TEXT,
        PRIMARY KEY(room,recipient,device,seq));
    CREATE TABLE IF NOT EXISTS prekeys(
        room TEXT, owner TEXT, device TEXT, prekey TEXT UNIQUE, claimant TEXT, request TEXT,
        UNIQUE(room,owner,device,claimant,request));
    CREATE INDEX IF NOT EXISTS pending ON prekeys(room,owner,device,claimant);",
    )?;
    erasure::initialize(db)?;
    devices::reconcile(db)?;
    erasure::purge_unclaimed(db)
}

fn execute(db: &mut Connection, request: Request) -> Result<Value> {
    let Request {
        room,
        actor,
        proof,
        command,
    } = request;
    if !valid(&room) || !valid(&actor) {
        return Err(INVALID);
    }
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| FAILED)?;
    devices::authenticate(&tx, &actor, &proof, &command)?;
    let output = match command {
        Command::Upload { chunk } => files::upload(&tx, &room, &actor, &proof.device, chunk)?,
        Command::Download { seq, part, index } => {
            files::download(&tx, &room, &actor, &proof.device, seq, part, index)?
        }
        Command::Approve {
            device,
            key,
            fingerprint,
        } => devices::approve(&tx, &actor, &proof.device, &device, &key, &fingerprint)?,
        Command::Enroll { .. } => json!({"ok":true}),
        Command::Devices { owner } => devices::list(&tx, &owner)?,
        Command::Revoke { device } => devices::revoke(&tx, &actor, &device)?,
        Command::Append {
            id,
            expected,
            packets,
            files,
        } => {
            if !valid(&id) || expected < 0 || packets.is_empty() || packets.len() > 256 {
                return Err(INVALID);
            }
            use sha2::{Digest, Sha256};
            let digest = hex::encode(Sha256::digest(
                match &files {
                    Some(sizes) => serde_json::to_vec(&(&proof.device, expected, &packets, sizes)),
                    None => serde_json::to_vec(&(&proof.device, expected, &packets)),
                }
                .map_err(|_| INVALID)?,
            ));
            let previous = tx
                .query_row(
                    "SELECT seq,digest FROM events WHERE room=? AND actor=? AND id=?",
                    params![room, actor, id],
                    |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)),
                )
                .optional()
                .map_err(|_| FAILED)?;
            if let Some((seq, stored)) = previous {
                if digest != stored {
                    return Err(CONFLICT);
                }
                tx.commit().map_err(|_| FAILED)?;
                return Ok(json!({"seq":seq}));
            }
            let head: i64 = tx
                .query_row(
                    "SELECT coalesce(max(seq),0) FROM events WHERE room=?",
                    [&room],
                    |r| r.get(0),
                )
                .map_err(|_| FAILED)?;
            if expected != head {
                return Err(StatusCode::PRECONDITION_FAILED);
            }
            let seq = head + 1;
            if let Some(sizes) = &files {
                files::publish(
                    &tx,
                    files::Upload {
                        room: &room,
                        owner: &actor,
                        device: &proof.device,
                        id: &id,
                    },
                    seq,
                    sizes,
                )?;
            }
            tx.execute(
                "INSERT INTO events VALUES(?,?,?,?,?)",
                params![room, seq, actor, id, digest],
            )
            .map_err(|_| FAILED)?;
            tx.execute(
                "INSERT INTO event_devices VALUES(?,?,?)",
                params![room, seq, proof.device],
            )
            .map_err(|_| FAILED)?;
            let mut seen = std::collections::HashSet::new();
            for p in &packets {
                if !valid(&p.recipient)
                    || !valid(&p.device)
                    || !encoded(&p.ciphertext)
                    || !seen.insert((&p.recipient, &p.device))
                {
                    return Err(INVALID);
                }
                // The idempotency lookup above already returned any committed delivery.
                // An inactive target now means the whole batch is definitively rejected.
                devices::require_active(&tx, &p.recipient, &p.device).map_err(|status| {
                    if status == StatusCode::FORBIDDEN {
                        StatusCode::PRECONDITION_FAILED
                    } else {
                        status
                    }
                })?;
                tx.execute(
                    "INSERT INTO inbox VALUES(?,?,?,?,?)",
                    params![room, p.recipient, p.device, seq, p.ciphertext],
                )
                .map_err(|_| FAILED)?;
            }
            json!({"seq":seq})
        }
        Command::ClearDelivered { through, id } => {
            if through <= 0 || !valid(&id) {
                return Err(INVALID);
            }
            let known: bool = tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM events WHERE room=? AND seq=? AND id=?)",
                    params![room, through, id],
                    |row| row.get(0),
                )
                .map_err(|_| FAILED)?;
            if !known {
                return Err(StatusCode::PRECONDITION_FAILED);
            }
            // Preserve the existing attachment deadline without retaining message ciphertext.
            tx.execute("INSERT INTO download_grants(room,recipient,device,seq,expires)
                 SELECT i.room,i.recipient,i.device,i.seq,max(c.expires)
                 FROM inbox i JOIN chunks c ON i.room=c.room AND i.seq=c.seq
                 WHERE i.room=? AND i.recipient=? AND i.device=? AND i.seq<=? AND c.expires>unixepoch()
                 GROUP BY i.room,i.recipient,i.device,i.seq",
                params![room,actor,proof.device,through]).map_err(|_|FAILED)?;
            let cleared = tx
                .execute(
                    "DELETE FROM inbox WHERE room=? AND recipient=? AND device=? AND seq<=?",
                    params![room, actor, proof.device, through],
                )
                .map_err(|_| FAILED)?;
            json!({"cleared":cleared})
        }
        Command::Read { after, device } => {
            if after < 0 || !valid(&device) {
                return Err(INVALID);
            }
            let mut query=tx.prepare("SELECT seq,actor,id,ciphertext,event_devices.device FROM inbox JOIN events USING(room,seq) JOIN event_devices USING(room,seq) WHERE room=? AND recipient=? AND inbox.device=? AND seq>? ORDER BY seq LIMIT 9").map_err(|_|FAILED)?;
            let mut items=query.query_map(params![room,actor,device,after],|r|Ok(json!({"seq":r.get::<_,i64>(0)?,"sender":r.get::<_,String>(1)?,"id":r.get::<_,String>(2)?,"ciphertext":r.get::<_,String>(3)?,"senderDevice":r.get::<_,String>(4)?}))).map_err(|_|FAILED)?.collect::<rusqlite::Result<Vec<_>>>().map_err(|_|FAILED)?;
            let more = items.len() > 8;
            items.truncate(8);
            let head: i64 = tx
                .query_row(
                    "SELECT coalesce(max(seq),0) FROM events WHERE room=?",
                    [room],
                    |r| r.get(0),
                )
                .map_err(|_| FAILED)?;
            json!({"items":items,"head":head,"more":more})
        }
        Command::Publish { device, prekey } => {
            if !valid(&device) || !encoded(&prekey) || prekey.len() > 16384 {
                return Err(INVALID);
            }
            if erasure::retired(&tx, &prekey).map_err(|_| FAILED)? {
                return Err(CONFLICT);
            }
            tx.execute("INSERT INTO prekeys(room,owner,device,prekey) VALUES(?,?,?,?) ON CONFLICT(prekey) DO NOTHING",params![room,actor,device,prekey]).map_err(|_|FAILED)?;
            json!({"ok":true})
        }
        Command::Claim { owner, device, id } => {
            if !valid(&owner)
                || !valid(&device)
                || !valid(&id)
                || (owner == actor && device == proof.device)
            {
                return Err(INVALID);
            }
            let prekey = tx
                .query_row(
                    "UPDATE prekeys SET claimant=?4, request=?5 WHERE rowid=(
              SELECT rowid FROM prekeys WHERE room=?1 AND owner=?2 AND device=?3
              AND (claimant IS NULL OR (claimant=?4 AND request=?5))
              ORDER BY claimant IS NULL,rowid LIMIT 1) RETURNING prekey",
                    params![
                        room,
                        owner,
                        device,
                        actor,
                        format!("{}:{}", proof.device, id)
                    ],
                    |r| r.get::<_, String>(0),
                )
                .optional()
                .map_err(|_| FAILED)?
                .ok_or(StatusCode::NOT_FOUND)?;
            json!({"prekey":prekey})
        }
    };
    tx.commit().map_err(|_| FAILED)?;
    Ok(output)
}

#[derive(Clone)]
struct Store {
    db: Arc<Mutex<Connection>>,
    tokens: BearerTokens,
    erasure: Option<BearerTokens>,
    journal: Option<BearerTokens>,
}

async fn relay(
    State(store): State<Store>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Result<Json<Value>> {
    let auth = headers
        .get("authorization")
        .ok_or(StatusCode::UNAUTHORIZED)?;
    if !store.tokens.accepts_header(auth.as_bytes()) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    let request = serde_json::from_slice(&body).map_err(|_| INVALID)?;
    tokio::task::spawn_blocking(move || {
        let mut db = store.db.lock().map_err(|_| FAILED)?;
        execute(&mut db, request).map(Json)
    })
    .await
    .map_err(|_| FAILED)?
}

#[tokio::main]
async fn main() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let tokens = BearerTokens::load_checked("ASM_RELAY_TOKEN", valid)?;
    let erasure = if credentials::token_configured("ASM_RELAY_ERASURE_TOKEN") {
        let scoped = BearerTokens::load_checked("ASM_RELAY_ERASURE_TOKEN", valid)?;
        if tokens.overlaps(&scoped) {
            return Err("relay delivery and erasure credentials must be distinct".into());
        }
        Some(scoped)
    } else {
        None
    };
    let journal = if credentials::token_configured("ASM_RELAY_JOURNAL_TOKEN") {
        let scoped = BearerTokens::load_checked("ASM_RELAY_JOURNAL_TOKEN", valid)?;
        if tokens.overlaps(&scoped)
            || erasure
                .as_ref()
                .is_some_and(|other| other.overlaps(&scoped))
        {
            return Err("journal and relay credentials must be distinct".into());
        }
        Some(scoped)
    } else {
        None
    };
    let db = Connection::open(std::env::var("ASM_RELAY_DB")?)?;
    initialize(&db)?;
    if journal.is_some() {
        journal::initialize(&db)?;
    }
    let state = Store {
        journal,
        db: Arc::new(Mutex::new(db)),
        tokens,
        erasure,
    };
    let cleanup = state.db.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(300)).await;
            let db = cleanup.clone();
            let result = tokio::task::spawn_blocking(move || {
                db.lock().ok().is_some_and(|guard| {
                    files::purge(&guard)
                        .and_then(|()| devices::purge_expired(&guard))
                        .and_then(|()| erasure::purge_unclaimed(&guard))
                        .is_ok()
                })
            })
            .await;
            if !matches!(result, Ok(true)) {
                eprintln!("Relay cleanup failed")
            }
        }
    });
    let router = Router::new()
        .route("/v1", post(relay))
        .route(
            "/v1/directory-changes",
            post(journal::handle).layer(DefaultBodyLimit::max(128)),
        )
        .route(
            "/v1/erase-account",
            post(erasure::handle).layer(DefaultBodyLimit::max(512)),
        )
        .layer(DefaultBodyLimit::max(1048576))
        .with_state(state);
    let port = std::env::var("ASM_RELAY_PORT")
        .unwrap_or_else(|_| "9781".into())
        .parse::<u16>()?;
    #[cfg(unix)]
    if std::env::var("ASM_PRIVATE_TRANSPORT").as_deref() == Ok("unix") {
        let listener = credentials::private_listener("/run/asm-relay/service.sock")?;
        println!("unix");
        axum::serve(tokio::net::UnixListener::from_std(listener)?, router).await?;
        return Ok(());
    }
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    println!("{}", listener.local_addr()?);
    axum::serve(listener, router).await?;
    Ok(())
}

#[cfg(test)]
mod tests;
