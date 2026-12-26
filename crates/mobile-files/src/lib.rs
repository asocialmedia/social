use age::{pq::Identity, secrecy::ExposeSecret};
use jni::{
    EnvUnowned,
    objects::{JByteArray, JClass},
};
use zeroize::Zeroizing;

const LIMIT: usize = 32 * 1024 * 1024;
const OVERHEAD: usize = 65536;

fn transform(op: i32, key: &[u8], input: &[u8]) -> Option<Vec<u8>> {
    if op == 0 && key.is_empty() && input.is_empty() {
        return Some(
            Identity::generate()
                .to_string()
                .expose_secret()
                .as_bytes()
                .to_vec(),
        );
    }
    let value = std::str::from_utf8(key).ok()?;
    if op == 4 && !input.is_empty() && input.len() <= LIMIT {
        if let Ok(recipient) = value.parse::<age::pq::Recipient>() {
            return age::encrypt(&recipient, input).ok();
        }
        // Existing browser transfer keys are non-exportable X25519 keys.
        #[allow(deprecated)]
        let recipient = value.parse::<age::x25519::Recipient>().ok()?;
        return age::encrypt(&recipient, input).ok();
    }
    let identity = value.parse::<Identity>().ok()?;
    if op == 3 && input.is_empty() {
        return Some(identity.to_public().to_string().into_bytes());
    }
    if input.is_empty() {
        return None;
    }
    match op {
        1 if input.len() <= LIMIT => age::encrypt(&identity.to_public(), input).ok(),
        2 if input.len() <= LIMIT + OVERHEAD => age::decrypt(&identity, input)
            .ok()
            .filter(|bytes| !bytes.is_empty() && bytes.len() <= LIMIT),
        _ => None,
    }
}

// JNI resolves this unique symbol for the static method on NativeAge.
#[allow(unsafe_code)]
#[unsafe(no_mangle)]
pub extern "system" fn Java_expo_modules_securemessaging_NativeAge_transform<'local>(
    mut caller: EnvUnowned<'local>,
    _class: JClass<'local>,
    op: i32,
    key: JByteArray<'local>,
    input: JByteArray<'local>,
) -> JByteArray<'local> {
    caller
        .with_env(|env| -> jni::errors::Result<_> {
            if key.len(env)? > 4096 || input.len(env)? > LIMIT + OVERHEAD {
                return env.byte_array_from_slice(&[]);
            }
            let key = Zeroizing::new(env.convert_byte_array(&key)?);
            let input = Zeroizing::new(env.convert_byte_array(&input)?);
            let result = Zeroizing::new(transform(op, &key, &input).unwrap_or_default());
            env.byte_array_from_slice(&result)
        })
        .resolve::<jni::errors::ThrowRuntimeExAndDefault>()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exports_only_to_valid_public_recipients() {
        let key = transform(0, &[], &[]).unwrap();
        let public = transform(3, &key, &[]).unwrap();
        let sealed = transform(4, &public, b"history").unwrap();
        assert_eq!(transform(2, &key, &sealed).unwrap(), b"history");
        assert!(transform(4, &key, b"history").is_none());
        assert!(transform(4, b"unknown", b"history").is_none());
    }

    #[test]
    fn binary_attachment_requires_the_original_key_and_complete_file() {
        let key = transform(0, &[], &[]).unwrap();
        let other = transform(0, &[], &[]).unwrap();
        let file = vec![19; 524289];
        let mut sealed = transform(1, &key, &file).unwrap();
        assert_eq!(transform(2, &key, &sealed).unwrap(), file);
        assert!(transform(2, &other, &sealed).is_none());
        sealed.pop();
        assert!(transform(2, &key, &sealed).is_none());
        assert!(transform(1, &key, &[]).is_none());
        assert!(transform(1, &key, &vec![0; LIMIT + 1]).is_none());
    }
}
