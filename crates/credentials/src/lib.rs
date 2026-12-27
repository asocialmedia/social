use anyhow::{Result, ensure};
use sha2::{Digest, Sha256};
use std::env;
use subtle::ConstantTimeEq;

pub fn token_configured(key: &str) -> bool {
    env::var_os(key).is_some() || env::var_os(format!("{key}_FILE")).is_some()
}

pub fn token(key: &str) -> Result<String> {
    let file = env::var_os(format!("{key}_FILE"));
    let inline = env::var_os(key);
    let value = match (inline, file) {
        (Some(value), None) => value
            .into_string()
            .map_err(|_| anyhow::anyhow!("invalid {key}"))?,
        (None, Some(path)) => {
            use std::io::Read;
            let mut data = String::new();
            std::fs::File::open(path)?
                .take(515)
                .read_to_string(&mut data)?;
            data.strip_suffix("\r\n")
                .or_else(|| data.strip_suffix('\n'))
                .unwrap_or(&data)
                .to_owned()
        }
        (None, None) => anyhow::bail!("missing {key}"),
        _ => anyhow::bail!("conflicting sources for {key}"),
    };
    validate_token(key, &value)?;
    Ok(value)
}

fn validate_token(key: &str, value: &str) -> Result<()> {
    ensure!(
        (32..=512).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_graphic()),
        "invalid {key}"
    );
    Ok(())
}

#[derive(Clone)]
pub struct BearerTokens {
    current: [u8; 32],
    previous: Option<([u8; 32], u64)>,
}

fn now_seconds() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(u64::MAX, |value| value.as_secs())
}

impl BearerTokens {
    pub fn load(key: &str) -> Result<Self> {
        Self::load_checked(key, |_| true)
    }

    pub fn load_checked(key: &str, valid: impl Fn(&str) -> bool) -> Result<Self> {
        let load = |name: &str| -> Result<String> {
            let value = token(name)?;
            ensure!(valid(&value), "invalid {name}");
            Ok(value)
        };
        let previous_key = format!("{key}_PREVIOUS");
        let previous = if token_configured(&previous_key) {
            let until = env::var(format!("{previous_key}_UNTIL"))?.parse::<u64>()?;
            ensure!(
                until <= now_seconds().saturating_add(86400),
                "overlap exceeds one day for {key}"
            );
            Some((load(&previous_key)?, until))
        } else {
            None
        };
        Self::new(
            &load(key)?,
            previous
                .as_ref()
                .map(|(value, until)| (value.as_str(), *until)),
        )
    }

    pub fn new(current: &str, previous: Option<(&str, u64)>) -> Result<Self> {
        validate_token("current token", current)?;
        if let Some((old, _)) = previous {
            validate_token("previous token", old)?;
        }
        let digest = |value: &str| -> [u8; 32] { Sha256::digest(format!("Bearer {value}")).into() };
        Ok(Self {
            current: digest(current),
            previous: previous.map(|(value, until)| (digest(value), until)),
        })
    }

    pub fn overlaps(&self, other: &Self) -> bool {
        let contains = |digest: &[u8; 32]| {
            bool::from(self.current.ct_eq(digest))
                || self
                    .previous
                    .as_ref()
                    .is_some_and(|(old, _)| bool::from(old.ct_eq(digest)))
        };
        contains(&other.current)
            || other
                .previous
                .as_ref()
                .is_some_and(|(old, _)| contains(old))
    }

    pub fn accepts_header(&self, header: &[u8]) -> bool {
        let digest: [u8; 32] = Sha256::digest(header).into();
        let actual = &digest;
        let current = self.current.ct_eq(actual);
        if let Some((old, until)) = &self.previous
            && now_seconds() < *until
        {
            return bool::from(current | old.ct_eq(actual));
        }
        bool::from(current)
    }
}

#[cfg(unix)]
pub fn private_listener(path: &str) -> Result<std::os::unix::net::UnixListener> {
    use std::os::unix::{
        fs::{FileTypeExt, PermissionsExt},
        net::{UnixListener, UnixStream},
    };
    use std::{fs, io::ErrorKind};
    if let Ok(metadata) = fs::symlink_metadata(path) {
        ensure!(metadata.file_type().is_socket(), "expected a socket");
        match UnixStream::connect(path) {
            Err(error) if error.kind() == ErrorKind::ConnectionRefused => fs::remove_file(path)?,
            _ => anyhow::bail!("socket already in use"),
        }
    }
    let listener = UnixListener::bind(path)?;
    fs::set_permissions(path, fs::Permissions::from_mode(0o660))?;
    listener.set_nonblocking(true)?;
    Ok(listener)
}

#[cfg(all(test, unix))]
#[test]
fn private_socket_preserves_active_listeners_and_non_socket_files() {
    use std::{fs, os::unix::fs::PermissionsExt};
    let directory = std::env::temp_dir().join(format!("asm-socket-{}", std::process::id()));
    fs::create_dir(&directory).unwrap();
    let file = directory.join("socket");
    let path = file.to_str().unwrap();
    let first = private_listener(path).unwrap();
    assert_eq!(
        fs::metadata(path).unwrap().permissions().mode() & 0o777,
        0o660
    );
    assert!(private_listener(path).is_err());
    drop(first);
    drop(private_listener(path).unwrap());
    fs::remove_file(path).unwrap();
    fs::write(path, "preserve").unwrap();
    assert!(private_listener(path).is_err());
    assert_eq!(fs::read_to_string(path).unwrap(), "preserve");
    fs::remove_dir_all(directory).unwrap();
}
