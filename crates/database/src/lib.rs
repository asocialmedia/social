#![forbid(unsafe_code)]
use redis::aio::{ConnectionManager, ConnectionManagerConfig};
use std::time::Duration;
pub const CLAIM: &str = r#"
local current=redis.call('GET',KEYS[1])
if current then return current end
redis.call('SET',KEYS[1],ARGV[1],'PX',ARGV[2])
return ARGV[1]
"#;
pub const FINISH: &str = r#"
if redis.call('GET',KEYS[1]) ~= ARGV[1] then return 0 end
if ARGV[2]=='' then return redis.call('DEL',KEYS[1]) end
redis.call('SET',KEYS[1],ARGV[2],'PX',2000)
return 1
"#;
pub async fn connect(url: String) -> redis::RedisResult<ConnectionManager> {
    let cfg = ConnectionManagerConfig::new()
        .set_response_timeout(Some(Duration::from_millis(20)))
        .set_connection_timeout(Some(Duration::from_secs(2)));
    let client = redis::Client::open(url)?;
    ConnectionManager::new_with_config(client, cfg).await
}
