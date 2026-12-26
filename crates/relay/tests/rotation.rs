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
    let mut stream = TcpStream::connect(address).await.unwrap();
    let request = format!(
        "POST /v1 HTTP/1.1\r\nHost: {address}\r\nAuthorization: Bearer {token}\r\nConnection: close\r\nContent-Length: 2\r\n\r\n{{}}"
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
