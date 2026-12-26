use akd::{
    AkdLabel, AkdValue, EpochHash, WhatsAppV1Configuration as Config,
    append_only_zks::AzksParallelismConfig,
    directory::Directory,
    storage::{StorageManager, memory::AsyncInMemoryDatabase},
};
use anyhow::{Result, ensure};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;

#[derive(Clone)]
pub struct Vrf(pub [u8; 32]);
#[async_trait::async_trait]
impl akd::ecvrf::VRFKeyStorage for Vrf {
    async fn retrieve(&self) -> Result<Vec<u8>, akd::ecvrf::VrfError> {
        Ok(self.0.to_vec())
    }
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Change {
    pub seq: i64,
    pub label: String,
    pub roster: String,
}

pub fn digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

pub struct Log {
    db: Connection,
    directory: Directory<Config, AsyncInMemoryDatabase, Vrf>,
    tail: Option<Change>,
    root: [u8; 32],
    healthy: bool,
    audit_dir: Option<std::path::PathBuf>,
}

impl Log {
    pub async fn open(
        db: Connection,
        key: Vrf,
        audit_dir: Option<std::path::PathBuf>,
    ) -> Result<Self> {
        db.execute_batch("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE;
          CREATE TABLE IF NOT EXISTS checkpoints(seq INTEGER PRIMARY KEY,label TEXT NOT NULL,roster TEXT NOT NULL,root BLOB NOT NULL);
          CREATE INDEX IF NOT EXISTS by_label ON checkpoints(label,seq); COMMIT;")?;
        let storage = StorageManager::new_no_cache(AsyncInMemoryDatabase::new());
        let directory = Directory::new(storage, key, AzksParallelismConfig::default()).await?;
        let mut log = Self {
            db,
            directory,
            tail: None,
            root: [0; 32],
            healthy: true,
            audit_dir,
        };
        loop {
            let row = log.db.query_row(
                "SELECT seq,label,roster,root FROM checkpoints WHERE seq>? ORDER BY seq LIMIT 1",
                [i64::try_from(log.epoch())?],
                |r| {
                    let change = Change { seq:r.get(0)?, label:r.get(1)?, roster:r.get(2)? };
                    Ok((change,r.get::<_,Vec<u8>>(3)?))
                },
            ).optional()?;
            let Some((change, root)) = row else { break };
            log.apply(change, Some(root)).await?;
        }
        Ok(log)
    }
    pub fn epoch(&self) -> u64 {
        self.tail.as_ref().map_or(0, |c| c.seq as u64)
    }
    async fn apply(&mut self, change: Change, expected: Option<Vec<u8>>) -> Result<()> {
        ensure!(
            self.healthy
                && u64::try_from(change.seq)? == self.epoch() + 1
                && digest(&change.label)
                && digest(&change.roster)
        );
        // Any cancellation or failure after publication requires replay from disk.
        self.healthy = false;
        let EpochHash(epoch, root) = self
            .directory
            .publish(vec![(
                AkdLabel::from(change.label.as_str()),
                AkdValue::from(change.roster.as_str()),
            )])
            .await?;
        ensure!(epoch == u64::try_from(change.seq)?);
        let mut exported = None;
        if epoch > 1 {
            let proof = self.directory.audit(epoch - 1, epoch).await?;
            if self.audit_dir.is_some() {
                ensure!(proof.epochs == [epoch - 1] && proof.proofs.len() == 1);
                exported = Some(
                    akd::local_auditing::AuditBlob::new(
                        self.root,
                        root,
                        epoch - 1,
                        &proof.proofs[0],
                    )
                    .map_err(|_| anyhow::anyhow!("audit encoding failed"))?,
                );
            }
            akd::auditor::audit_verify::<Config>(vec![self.root, root], proof).await?;
        }
        if let Some(previous) = expected {
            ensure!(previous == root);
        } else {
            self.db.execute(
                "INSERT INTO checkpoints(seq,label,roster,root) VALUES(?,?,?,?)",
                params![i64::try_from(epoch)?, change.label, change.roster, root],
            )?;
        }
        if let (Some(dir), Some(blob)) = (&self.audit_dir, exported) {
            crate::audit::publish(dir, blob)?;
        }
        self.root = root;
        self.tail = Some(change);
        self.healthy = true;
        Ok(())
    }
    pub async fn ingest(&mut self, changes: Vec<Change>) -> Result<()> {
        ensure!(changes.len() <= 65 && self.healthy);
        let mut iter = changes.into_iter();
        if let Some(tail) = &self.tail {
            ensure!(iter.next().as_ref() == Some(tail));
        }
        for change in iter {
            self.apply(change, None).await?;
        }
        Ok(())
    }
    pub async fn lookup(&mut self, label: &str) -> Result<Option<(String, u64, String)>> {
        ensure!(self.healthy && digest(label));
        let row = self
            .db
            .query_row(
                "SELECT roster FROM checkpoints WHERE label=? ORDER BY seq DESC LIMIT 1",
                [label],
                |r| r.get::<_, String>(0),
            )
            .optional()?;
        let Some(roster) = row else { return Ok(None) };
        let (proof, head) = self.directory.lookup(AkdLabel::from(label)).await?;
        ensure!(head.epoch() == self.epoch() && head.hash() == self.root);
        let key = self.directory.get_public_key().await?;
        let result = akd::client::lookup_verify::<Config>(
            key.as_bytes(),
            head.hash(),
            head.epoch(),
            AkdLabel::from(label),
            proof,
        )
        .map_err(|_| anyhow::anyhow!("invalid lookup proof"))?;
        ensure!(result.value == AkdValue::from(roster.as_str()));
        Ok(Some((roster, result.version, hex::encode(self.root))))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn change(seq: i64, value: &str) -> Change {
        Change {
            seq,
            label: "a".repeat(64),
            roster: value.repeat(64),
        }
    }
    #[tokio::test]
    async fn verified_changes_survive_restart_and_reject_forks() -> Result<()> {
        let key = Vrf([7; 32]);
        let mut log = Log::open(Connection::open_in_memory()?, key.clone(), None).await?;
        let label = "a".repeat(64);
        assert!(log.lookup(&label).await?.is_none());
        log.ingest(vec![change(1, "b"), change(2, "c")]).await?;
        let result = log.lookup(&label).await?.unwrap();
        assert_eq!(result.0, "c".repeat(64));
        assert_eq!(result.1, 2);
        assert!(digest(&result.2));
        let mut log = Log::open(log.db, key.clone(), None).await?;
        assert_eq!(log.lookup(&label).await?.unwrap(), result);
        for page in [
            vec![],
            vec![change(2, "f")],
            vec![change(2, "c"), change(4, "a")],
            vec![change(2, "c"), change(3, "z")],
        ] {
            assert!(log.ingest(page).await.is_err());
        }
        log.ingest(vec![change(2, "c"), change(3, "b")]).await?;
        assert_eq!(log.lookup(&label).await?.unwrap().1, 3);
        log.db
            .execute("UPDATE checkpoints SET root=zeroblob(32) WHERE seq=1", [])?;
        assert!(Log::open(log.db, key, None).await.is_err());
        Ok(())
    }
    #[tokio::test]
    async fn failed_checkpoint_disables_signing_until_restart() -> Result<()> {
        let mut log = Log::open(Connection::open_in_memory()?, Vrf([9; 32]), None).await?;
        log.db.execute_batch("PRAGMA query_only=ON;")?;
        assert!(log.ingest(vec![change(1, "a")]).await.is_err());
        assert!(log.lookup(&"a".repeat(64)).await.is_err());
        assert!(log.ingest(vec![]).await.is_err());
        Ok(())
    }

    #[tokio::test]
    async fn offline_auditor_checks_each_transition_and_both_observations() -> Result<()> {
        use crate::audit::verify;
        use std::fs;
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&dir)?;
        let key = Vrf([3; 32]);
        let mut log = Log::open(
            Connection::open_in_memory()?,
            key.clone(),
            Some(dir.clone()),
        )
        .await?;
        log.ingest(vec![change(1, "a")]).await?;
        let first = format!("1:{}", hex::encode(log.root));
        log.ingest(vec![change(1, "a"), change(2, "c"), change(3, "b")])
            .await?;
        let last = format!("3:{}", hex::encode(log.root));
        verify(&dir, &first, &last).await?;
        verify(&dir, &first, &first).await?;
        assert!(verify(&dir, &last, &first).await.is_err());
        assert!(
            verify(&dir, &first, &format!("3:{}", "0".repeat(64)))
                .await
                .is_err()
        );
        assert!(
            verify(&dir, &format!("1:{}", "0".repeat(64)), &last)
                .await
                .is_err()
        );
        let path = dir.join("2.json");
        fs::remove_file(&path)?;
        assert!(verify(&dir, &first, &last).await.is_err());
        let log = Log::open(log.db, key.clone(), Some(dir.clone())).await?;
        verify(&dir, &first, &last).await?;
        let mut data: serde_json::Value = serde_json::from_slice(&fs::read(&path)?)?;
        data["proof"] = serde_json::json!("ff");
        fs::write(&path, serde_json::to_vec(&data)?)?;
        assert!(verify(&dir, &first, &last).await.is_err());
        assert!(Log::open(log.db, key, Some(dir.clone())).await.is_err());
        fs::remove_dir_all(dir)?;
        Ok(())
    }
}
