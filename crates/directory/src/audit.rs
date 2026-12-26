use akd::{
    AppendOnlyProof, WhatsAppV1Configuration as Config,
    local_auditing::{AuditBlob, AuditBlobName},
};
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::Path,
};

const LIMIT: u64 = 1024 * 1024;
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    name: String,
    proof: String,
}

fn read(path: &Path) -> Result<Vec<u8>> {
    ensure!(
        fs::symlink_metadata(path)?.is_file(),
        "expected a regular audit file"
    );
    let mut data = Vec::new();
    File::open(path)?.take(LIMIT + 1).read_to_end(&mut data)?;
    ensure!(data.len() as u64 <= LIMIT, "audit file too large");
    Ok(data)
}

pub fn publish(directory: &Path, blob: AuditBlob) -> Result<()> {
    let record = Record {
        name: blob.name.to_string(),
        proof: hex::encode(blob.data),
    };
    let bytes = serde_json::to_vec(&record)?;
    ensure!(bytes.len() as u64 <= LIMIT);
    let file = directory.join(format!("{}.json", blob.name.epoch));
    if file.try_exists()? {
        ensure!(read(&file)? == bytes, "conflicting audit record");
        return Ok(());
    }
    let temp = directory.join(format!(".{}.tmp", uuid::Uuid::new_v4()));
    let mut handle = File::create_new(&temp)?;
    let result = (|| -> Result<()> {
        handle.write_all(&bytes)?;
        handle.sync_all()?;
        fs::hard_link(&temp, &file)?;
        Ok(())
    })();
    fs::remove_file(&temp)?;
    result?;
    File::open(directory)?.sync_all()?;
    Ok(())
}

fn checkpoint(value: &str) -> Result<(u64, [u8; 32])> {
    let (epoch, root) = value.split_once(':').context("expected epoch:root")?;
    let epoch = epoch.parse::<u64>()?;
    ensure!(epoch > 0 && super::log::digest(root));
    Ok((
        epoch,
        hex::decode(root)?
            .try_into()
            .map_err(|_| anyhow::anyhow!("invalid root"))?,
    ))
}

pub async fn verify(directory: &Path, from: &str, to: &str) -> Result<()> {
    let (start, mut root) = checkpoint(from)?;
    let (end, expected) = checkpoint(to)?;
    ensure!(start <= end, "directory rollback");
    for epoch in start..end {
        let bytes = read(&directory.join(format!("{epoch}.json")))
            .with_context(|| format!("missing or unreadable proof for epoch {epoch}"))?;
        let record: Record = serde_json::from_slice(&bytes)?;
        let name = AuditBlobName::try_from(record.name.as_str())
            .map_err(|_| anyhow::anyhow!("invalid audit name"))?;
        ensure!(
            name.to_string() == record.name && name.epoch == epoch && name.previous_hash == root,
            "discontinuous directory history"
        );
        let blob = AuditBlob {
            name,
            data: hex::decode(record.proof)?,
        };
        let (_, _, next, proof) = blob
            .decode()
            .map_err(|_| anyhow::anyhow!("invalid audit proof"))?;
        akd::auditor::audit_verify::<Config>(
            vec![root, next],
            AppendOnlyProof {
                epochs: vec![epoch],
                proofs: vec![proof],
            },
        )
        .await?;
        root = next;
    }
    ensure!(root == expected, "directory root mismatch");
    Ok(())
}
