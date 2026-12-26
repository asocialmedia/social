use super::*;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};

const CHUNK: usize = 512 * 1024;
const QUOTA: i64 = 256 * 1024 * 1024;

#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Sizes {
    file: usize,
    thumbnail: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Part {
    File,
    Thumbnail,
}

impl Part {
    fn name(&self) -> &'static str {
        match self {
            Self::File => "file",
            Self::Thumbnail => "thumbnail",
        }
    }
    fn limit(&self) -> usize {
        (match self {
            Self::File => 32 * 1024 * 1024,
            Self::Thumbnail => 1024 * 1024,
        }) + 65536
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Chunk {
    id: String,
    part: Part,
    index: usize,
    data: String,
}

pub fn initialize(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS chunks(
   room TEXT NOT NULL,owner TEXT NOT NULL,device TEXT NOT NULL,id TEXT NOT NULL,
   part TEXT NOT NULL,idx INTEGER NOT NULL,data BLOB NOT NULL,seq INTEGER,expires INTEGER NOT NULL,
   PRIMARY KEY(room,owner,device,id,part,idx));
   CREATE TABLE IF NOT EXISTS download_grants(
      room TEXT NOT NULL,recipient TEXT NOT NULL,device TEXT NOT NULL,
      seq INTEGER NOT NULL,expires INTEGER NOT NULL,
      PRIMARY KEY(room,recipient,device,seq));
   CREATE INDEX IF NOT EXISTS grants_expiry ON download_grants(expires);
   CREATE INDEX IF NOT EXISTS grants_device ON download_grants(recipient,device);
   CREATE INDEX IF NOT EXISTS chunks_expiry ON chunks(expires);
   CREATE INDEX IF NOT EXISTS chunks_owner ON chunks(owner);
   CREATE INDEX IF NOT EXISTS chunks_sequence ON chunks(room,seq,part,idx);",
    )?;
    purge(db)
}

pub fn purge(db: &Connection) -> rusqlite::Result<()> {
    db.execute("DELETE FROM download_grants WHERE expires<=unixepoch()", [])?;
    db.execute("DELETE FROM chunks WHERE expires<=unixepoch()", [])?;
    Ok(())
}

pub struct Upload<'a> {
    pub room: &'a str,
    pub owner: &'a str,
    pub device: &'a str,
    pub id: &'a str,
}

pub fn upload(
    tx: &Connection,
    room: &str,
    owner: &str,
    device: &str,
    chunk: Chunk,
) -> Result<Value> {
    let Chunk {
        id,
        part,
        index,
        data,
    } = chunk;
    if !valid(&id) || index >= part.limit().div_ceil(CHUNK) || data.len() > 699051 {
        return Err(INVALID);
    }
    let bytes = URL_SAFE_NO_PAD.decode(data).map_err(|_| INVALID)?;
    if bytes.is_empty() || bytes.len() > CHUNK || index * CHUNK + bytes.len() > part.limit() {
        return Err(INVALID);
    }
    let published: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM events WHERE room=? AND actor=? AND id=?)",
            params![room, owner, id],
            |r| r.get(0),
        )
        .map_err(|_| FAILED)?;
    if published {
        return Err(CONFLICT);
    }
    let previous=tx.query_row("SELECT data FROM chunks WHERE room=? AND owner=? AND device=? AND id=? AND part=? AND idx=?",
 params![room,owner,device,id,part.name(),index as i64],|r|r.get::<_,Vec<u8>>(0)).optional().map_err(|_|FAILED)?;
    if let Some(existing) = previous {
        if existing != bytes {
            return Err(CONFLICT);
        }
        return Ok(json!({"ok":true}));
    }
    let (used, count): (i64, i64) = tx
        .query_row(
            "SELECT coalesce(sum(length(data)),0),count(*) FROM chunks WHERE owner=?",
            [owner],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| FAILED)?;
    if used + bytes.len() as i64 > QUOTA || count >= 4096 {
        return Err(StatusCode::TOO_MANY_REQUESTS);
    }
    tx.execute("INSERT INTO chunks(room,owner,device,id,part,idx,data,expires) VALUES(?,?,?,?,?,?,?,unixepoch()+3600)",params![room,owner,device,id,part.name(),index as i64,bytes]).map_err(|_|FAILED)?;
    Ok(json!({"ok":true}))
}

pub fn publish(tx: &Connection, key: Upload<'_>, seq: i64, sizes: &Sizes) -> Result<()> {
    if sizes.file == 0 {
        return Err(INVALID);
    }
    for (part, size) in [(Part::File, sizes.file), (Part::Thumbnail, sizes.thumbnail)] {
        if size > part.limit() {
            return Err(INVALID);
        }
        let mut query=tx.prepare("SELECT idx,length(data) FROM chunks WHERE room=? AND owner=? AND device=? AND id=? AND part=? AND expires>unixepoch() ORDER BY idx").map_err(|_|FAILED)?;
        let lengths = query
            .query_map(
                params![key.room, key.owner, key.device, key.id, part.name()],
                |r| Ok((r.get::<_, u32>(0)? as usize, r.get::<_, u32>(1)? as usize)),
            )
            .map_err(|_| FAILED)?;
        let mut offset = 0;
        for row in lengths {
            let (index, length) = row.map_err(|_| FAILED)?;
            if index * CHUNK != offset || length != (size - offset).min(CHUNK) {
                return Err(INVALID);
            }
            offset += length;
        }
        if offset != size {
            return Err(StatusCode::PRECONDITION_FAILED);
        }
    }
    let changed=tx.execute("UPDATE chunks SET seq=?,expires=unixepoch()+604800 WHERE room=? AND owner=? AND device=? AND id=? AND expires>unixepoch()",params![seq,key.room,key.owner,key.device,key.id]).map_err(|_|FAILED)?;
    if changed != sizes.file.div_ceil(CHUNK) + sizes.thumbnail.div_ceil(CHUNK) {
        return Err(StatusCode::PRECONDITION_FAILED);
    }
    Ok(())
}

pub fn download(
    tx: &Connection,
    room: &str,
    actor: &str,
    device: &str,
    seq: i64,
    part: Part,
    index: usize,
) -> Result<Value> {
    if seq < 1 || index >= part.limit().div_ceil(CHUNK) {
        return Err(INVALID);
    }
    let bytes=tx.query_row("SELECT data FROM chunks c WHERE room=?1 AND seq=?2 AND part=?3 AND idx=?4 AND expires>unixepoch()
    AND ((owner=?5 AND device=?6) OR EXISTS(SELECT 1 FROM inbox i WHERE i.room=c.room AND i.seq=c.seq AND recipient=?5 AND i.device=?6)
    OR EXISTS(SELECT 1 FROM download_grants g WHERE g.room=c.room AND g.seq=c.seq AND g.recipient=?5 AND g.device=?6 AND g.expires>unixepoch()))",
 params![room,seq,part.name(),index as i64,actor,device],|r|r.get::<_,Vec<u8>>(0)).optional().map_err(|_|FAILED)?.ok_or(StatusCode::NOT_FOUND)?;
    Ok(json!({"data":URL_SAFE_NO_PAD.encode(bytes)}))
}
