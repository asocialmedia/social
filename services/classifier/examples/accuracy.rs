use anyhow::{Result, ensure};
use inference::{AREA, preprocess};
use ort::{session::Session, value::TensorRef};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::{self, BufRead, Read},
    time::Instant,
};

fn safe(scores: &[f32]) -> bool {
    f64::from(scores[2]) >= 0.9 && f64::from(scores[1]) <= 0.06 && f64::from(scores[0]) <= 0.04
}
#[test]
fn matches_javascript_thresholds() {
    assert!(!safe(&[0.04, 0.06, 0.9]));
    assert!(safe(&[0.03, 0.05, 0.92]));
}
fn predict(session: &mut Session, pixels: &[f32]) -> Result<(&'static str, bool)> {
    let tensor = TensorRef::from_array_view(([1, 3, 224, 224], pixels))?;
    let output = session.run(ort::inputs![tensor])?;
    let (_, scores) = output[0].try_extract_tensor::<f32>()?;
    ensure!(
        scores.len() == 3
            && scores.iter().all(|s| (0.0..=1.0).contains(s))
            && (scores.iter().sum::<f32>() - 1.).abs() <= 0.001,
        "invalid scores"
    );
    let i = (1..3).fold(0, |best, i| if scores[i] > scores[best] { i } else { best });
    Ok((["NSFL", "NSFW", "SFW"][i], i == 2 && safe(scores)))
}
fn main() -> Result<()> {
    let environment = ort::init_from(env::var("ORT_DYLIB_PATH")?)?.build()?;
    let load = |bytes: &[u8]| -> Result<Session> {
        Ok(Session::builder(&environment)?
            .with_intra_threads(1)
            .map_err(|e| anyhow::anyhow!(e.to_string()))?
            .commit_from_memory(bytes)?)
    };
    let reference = fs::read("services/classifier/model.onnx")?;
    ensure!(
        hex::encode(Sha256::digest(&reference))
            == "8c28c49d9075f3ad15ebdc2961f02d5b3f99be944815b848b49c9f0e6f3fb689",
        "unexpected model"
    );
    let candidate = fs::read(
        env::args()
            .nth(1)
            .ok_or_else(|| anyhow::anyhow!("candidate path required"))?,
    )?;
    ensure!(reference != candidate, "identical models");
    let mut sessions = [load(&reference)?, load(&candidate)?];
    let mut pixels = vec![0.; 3 * AREA];
    let mut times = [0u128; 2];
    let mut count = 0;
    for line in io::stdin().lock().lines() {
        let row: Value = serde_json::from_str(&line?)?;
        let mut bytes = Vec::new();
        fs::File::open(
            row["path"]
                .as_str()
                .ok_or_else(|| anyhow::anyhow!("missing path"))?,
        )?
        .take(4194305)
        .read_to_end(&mut bytes)?;
        ensure!(bytes.len() <= 4194304, "image too large");
        preprocess(&bytes, &mut pixels)?;
        let mut labels = [("", false); 2];
        for i in [count % 2, 1 - count % 2] {
            if count == 0 {
                predict(&mut sessions[i], &pixels)?;
            }
            let start = Instant::now();
            labels[i] = predict(&mut sessions[i], &pixels)?;
            times[i] += start.elapsed().as_micros();
        }
        count += 1;
        println!(
            "{}",
            json!({"id":hex::encode(Sha256::digest(&bytes)),"truth":row["truth"],"reference":labels[0].0,"candidate":labels[1].0,"referenceSafe":labels[0].1,"candidateSafe":labels[1].1})
        );
    }
    eprintln!(
        "{}",
        json!({"samples":count,"baselineUs":times[0],"candidateUs":times[1],"candidateSha256":hex::encode(Sha256::digest(&candidate))})
    );
    Ok(())
}
