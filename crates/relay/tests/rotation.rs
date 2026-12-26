use std::process::Stdio;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::process::Command;
use tokio::time::{sleep, timeout};

fn relay() -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_asm-relay"));
    cmd.env_clear()
        .env("ASM_RELAY_PORT", "0")
        .env("ASM_RELAY_DB", ":memory:")
        .kill_on_drop(true)
        .stdout(Stdio::piped());
    cmd
}

async fn status(address: &str, token: &str) -> u16 {
    post(address, token, "/v1", "{}").await
}

async fn post(address: &str, token: &str, path: &str, body: &str) -> u16 {
    let mut stream = TcpStream::connect(address).await.unwrap();
    let request = format!(
        "POST {path} HTTP/1.1\r\nHost: {address}\r\nAuthorization: Bearer {token}\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).await.unwrap();
    response.split_whitespace().nth(1).unwrap().parse().unwrap()
}

#[tokio::test]
async fn relay_expires_the_previous_file_credential_without_restart() {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
    let dir = std::env::temp_dir().join(format!(
        "asm-rotation-{}-{}",
        std::process::id(),
        now.as_nanos()
    ));
    std::fs::create_dir(&dir).unwrap();
    let current = "a".repeat(64);
    let previous = "b".repeat(64);
    let active_path = dir.join("current");
    let old_path = dir.join("previous");
    std::fs::write(&active_path, format!("{current}\r\n")).unwrap();
    std::fs::write(&old_path, format!("{previous}\n")).unwrap();
    let until = now.as_secs() + 3;
    let mut child = relay()
        .env("ASM_RELAY_TOKEN_FILE", &active_path)
        .env("ASM_RELAY_TOKEN_PREVIOUS_FILE", &old_path)
        .env("ASM_RELAY_TOKEN_PREVIOUS_UNTIL", until.to_string())
        .spawn()
        .unwrap();
    timeout(Duration::from_secs(10), async {
        let mut output = BufReader::new(child.stdout.take().unwrap()).lines();
        let address = output.next_line().await.unwrap().unwrap();
        assert!(address.starts_with("127.0.0.1:"));
        // Empty commands reach validation only after the credential is accepted.
        assert_eq!(status(&address, &previous).await, 400);
        assert_eq!(status(&address, &current).await, 400);
        assert_eq!(status(&address, &"c".repeat(64)).await, 401);
        sleep(Duration::from_secs(3)).await;
        assert_eq!(status(&address, &previous).await, 401);
        assert_eq!(status(&address, &current).await, 400);
    })
    .await
    .unwrap();
    child.kill().await.unwrap();
    std::fs::remove_dir_all(dir).unwrap();
}

#[tokio::test]
async fn invalid_rotation_configuration_stops_before_listening() {
    let current = "a".repeat(64);
    let old = "b".repeat(64);
    for (key, value) in [
        ("ASM_RELAY_TOKEN_FILE", "conflict"),
        ("ASM_RELAY_TOKEN_PREVIOUS", &old),
        ("ASM_RELAY_TOKEN_PREVIOUS_UNTIL", "18446744073709551615"),
    ] {
        let mut command = relay();
        command.env("ASM_RELAY_TOKEN", &current).env(key, value);
        if key.ends_with("UNTIL") {
            command.env("ASM_RELAY_TOKEN_PREVIOUS", &old);
        }
        let result = timeout(Duration::from_secs(5), command.output())
            .await
            .unwrap()
            .unwrap();
        assert!(!result.status.success());
        assert!(result.stdout.is_empty());
        let stderr = String::from_utf8_lossy(&result.stderr);
        assert!(!stderr.contains(&current) && !stderr.contains(&old));
    }
}

#[tokio::test]
async fn erasure_is_disabled_by_default_and_separate_from_web_delivery() {
    let web = "a".repeat(64);
    let worker = "b".repeat(64);
    let path = "/v1/erase-account";
    let body = r#"{"actor":"account"}"#;
    for enabled in [false, true] {
        let mut command = relay();
        command.env("ASM_RELAY_TOKEN", &web);
        if enabled {
            command.env("ASM_RELAY_ERASURE_TOKEN", &worker);
        }
        let mut child = command.spawn().unwrap();
        timeout(Duration::from_secs(10), async {
            let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
            let address = lines.next_line().await.unwrap().unwrap();
            assert_eq!(post(&address,&web,path,body).await,if enabled {401} else {404});
            assert_eq!(status(&address,&worker).await,401);
            if enabled {
                for invalid in [r#"{"actor":""}"#, r#"{"actor":"user","all":true}"#,r#"{"actor":"*"}"#] {
                    assert_eq!(post(&address,&worker,path,invalid).await,400);
                }
                assert_eq!(post(&address,&worker,path,&"x".repeat(513)).await,413);
                for _ in 0..2 {
                    assert_eq!(post(&address,&worker,path,body).await,204);
                }
                let enroll = format!(r#"{{"room":"room","actor":"account","command":{{"op":"enroll","fingerprint":"{}"}},"proof":{{"device":"d","key":"k","nonce":"id"}}}}"#, "aa".repeat(32));
                assert_eq!(post(&address,&web,"/v1",&enroll).await,403);
                assert_eq!(post(&address,&web,"/v1",&enroll.replace("account","other")).await,200);
            }
        }).await.unwrap();
        child.kill().await.unwrap();
    }
}

#[tokio::test]
async fn overlapping_web_and_worker_credentials_abort_startup() {
    let web = "a".repeat(64);
    let worker = "b".repeat(64);
    for previous in [false, true] {
        let mut command = relay();
        command.env("ASM_RELAY_TOKEN", &web).env(
            "ASM_RELAY_ERASURE_TOKEN",
            if previous { &worker } else { &web },
        );
        if previous {
            let expires = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_secs()
                + 120;
            command.env("ASM_RELAY_ERASURE_TOKEN_PREVIOUS", &web).env(
                "ASM_RELAY_ERASURE_TOKEN_PREVIOUS_UNTIL",
                expires.to_string(),
            );
        }
        let result = timeout(Duration::from_secs(5), command.output())
            .await
            .unwrap()
            .unwrap();
        assert!(!result.status.success());
        assert!(result.stdout.is_empty());
        assert!(String::from_utf8_lossy(&result.stderr).contains("must be distinct"));
    }
}

#[tokio::test]
async fn journal_requires_an_independent_credential() {
    let web = "w".repeat(64);
    let worker = "d".repeat(64);
    let reader = "r".repeat(64);
    for overlap in [&web, &worker] {
        let result = timeout(
            Duration::from_secs(5),
            relay()
                .env("ASM_RELAY_TOKEN", &web)
                .env("ASM_RELAY_ERASURE_TOKEN", &worker)
                .env("ASM_RELAY_JOURNAL_TOKEN", overlap)
                .output(),
        )
        .await
        .unwrap()
        .unwrap();
        assert!(!result.status.success());
        assert!(result.stdout.is_empty());
    }
    for enabled in [false, true] {
        let mut command = relay();
        command
            .env("ASM_RELAY_TOKEN", &web)
            .env("ASM_RELAY_ERASURE_TOKEN", &worker);
        if enabled {
            command.env("ASM_RELAY_JOURNAL_TOKEN", &reader);
        }
        let mut child = command.spawn().unwrap();
        timeout(Duration::from_secs(5), async {
            let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
            let address = lines.next_line().await.unwrap().unwrap();
            let path = "/v1/directory-changes";
            for token in [&worker, &web, &reader] {
                let expected = if !enabled {
                    404
                } else if token == &reader {
                    200
                } else {
                    401
                };
                assert_eq!(post(&address, token, path, r#"{"from":1}"#).await, expected);
            }
            assert_eq!(status(&address, &reader).await, 401);
            assert_eq!(
                post(&address, &reader, "/v1/erase-account", "{}").await,
                401
            );
        })
        .await
        .unwrap();
        child.kill().await.unwrap();
    }
}
