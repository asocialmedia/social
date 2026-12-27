mod audit;
mod log;

use anyhow::{Result, ensure};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode},
    routing::post,
};
use credentials::{BearerTokens, token};
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
use log::{Change, Log, Vrf, digest};
use serde::Deserialize;
use serde_json::json;
use std::{
    env,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::sync::Mutex;

struct Witness {
    log: Mutex<Log>,
    client: reqwest::Client,
    endpoint: String,
    reader: String,
    tokens: BearerTokens,
    signer: EncodingKey,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Query {
    label: String,
    nonce: String,
}

impl Witness {
    async fn changes(&self, from: u64) -> Result<Vec<Change>> {
        let mut response = self
            .client
            .post(&self.endpoint)
            .bearer_auth(&self.reader)
            .json(&json!({"from":from}))
            .send()
            .await?;
        ensure!(response.status() == StatusCode::OK);
        let mut data = Vec::new();
        while let Some(chunk) = response.chunk().await? {
            ensure!(data.len() + chunk.len() <= 16384);
            data.extend_from_slice(&chunk);
        }
        Ok(serde_json::from_slice(&data)?)
    }

    async fn attest(&self, query: Query) -> Result<Option<String>> {
        let mut log = tokio::time::timeout(Duration::from_secs(2), self.log.lock()).await?;
        let changes = self.changes(log.epoch().max(1)).await?;
        let full = changes.len() == 65;
        log.ingest(changes).await?;
        // Never sign a partial catch-up. Subsequent requests resume at the checkpoint.
        ensure!(!full);
        let Some((roster, version, root)) = log.lookup(&query.label).await? else {
            return Ok(None);
        };
        let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
        let claims = json!({"iss":"asm-directory-v1","aud":"asm:directory","sub":query.label,
            "jti":query.nonce,"epoch":log.epoch(),"root":root,"version":version,
            "roster":roster,"iat":now,"exp":now+60});
        let mut header = Header::new(Algorithm::ES256);
        header.typ = Some("asm-directory+jwt".into());
        Ok(Some(encode(&header, &claims, &self.signer)?))
    }
}

async fn handle(
    State(state): State<Arc<Witness>>,
    headers: HeaderMap,
    Json(query): Json<Query>,
) -> Result<String, StatusCode> {
    if !headers
        .get("authorization")
        .is_some_and(|auth| state.tokens.accepts_header(auth.as_bytes()))
    {
        return Err(StatusCode::UNAUTHORIZED);
    }
    if !digest(&query.label) || uuid::Uuid::parse_str(&query.nonce).is_err() {
        return Err(StatusCode::BAD_REQUEST);
    }
    state
        .attest(query)
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
        .ok_or(StatusCode::NOT_FOUND)
}

#[tokio::main]
async fn main() -> Result<()> {
    let args = env::args().skip(1).collect::<Vec<_>>();
    if let [command, dir, from, to] = args.as_slice()
        && command == "audit"
    {
        audit::verify(std::path::Path::new(dir), from, to).await?;
        println!("Directory checkpoints are consistent");
        return Ok(());
    }
    ensure!(
        args.is_empty(),
        "usage: asm-directory [audit DIRECTORY FROM TO]"
    );
    let audit_dir = env::var_os("ASM_DIRECTORY_AUDIT_DIR").map(std::path::PathBuf::from);
    if let Some(dir) = &audit_dir {
        ensure!(
            dir.is_absolute() && dir.is_dir(),
            "expected an existing absolute audit directory"
        );
    }
    let tokens = BearerTokens::load("ASM_DIRECTORY_TOKEN")?;
    let reader = token("ASM_RELAY_JOURNAL_TOKEN")?;
    let secret = token("ASM_DIRECTORY_VRF")?;
    let journal = BearerTokens::load("ASM_RELAY_JOURNAL_TOKEN")?;
    let vrf = BearerTokens::new(&secret, None)?;
    ensure!(
        !tokens.overlaps(&journal) && !vrf.overlaps(&tokens) && !vrf.overlaps(&journal),
        "overlapping credentials"
    );
    let mut seed = [0; 32];
    hex::decode_to_slice(secret, &mut seed)?;
    let signer =
        EncodingKey::from_ec_pem(&std::fs::read(env::var("ASM_DIRECTORY_SIGNING_KEY_FILE")?)?)?;
    let port = env::var("ASM_DIRECTORY_PORT")?.parse::<u16>()?;
    let relay = env::var("ASM_RELAY_PORT")?.parse::<u16>()?;
    ensure!(relay > 0 && relay != port);
    let path = env::var("ASM_DIRECTORY_DB")?;
    ensure!(std::path::Path::new(&path).is_absolute());
    let log = Log::open(rusqlite::Connection::open(path)?, Vrf(seed), audit_dir).await?;
    let client = reqwest::Client::builder();
    #[cfg(unix)]
    let client = if env::var("ASM_PRIVATE_TRANSPORT").as_deref() == Ok("unix") {
        client.unix_socket("/run/asm-relay/service.sock")
    } else {
        client
    };
    let state = Witness {
        log: Mutex::new(log),
        signer,
        reader,
        tokens,
        endpoint: format!("http://127.0.0.1:{relay}/v1/directory-changes"),
        client: client
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(2))
            .build()?,
    };
    let app = Router::new()
        .route("/v1/witness", post(handle))
        .layer(DefaultBodyLimit::max(512))
        .with_state(Arc::new(state));
    #[cfg(unix)]
    if std::env::var("ASM_PRIVATE_TRANSPORT").as_deref() == Ok("unix") {
        let listener = credentials::private_listener("/run/asm-directory/service.sock")?;
        println!("unix");
        axum::serve(tokio::net::UnixListener::from_std(listener)?, app).await?;
        return Ok(());
    }
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    println!("{}", listener.local_addr()?);
    axum::serve(listener, app).await?;
    Ok(())
}
