fn main() {
    // RUSTSEC-2026-0620 covers AKD's dalek 4 dependency on nightly x86-64 builds.
    // Environment rustflags can override the workspace config entirely.
    if std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("x86_64") {
        assert!(
            std::env::var("CARGO_CFG_CURVE25519_DALEK_BACKEND").as_deref() == Ok("serial"),
            "The directory requires the serial dalek backend on x86_64. Preserve the workspace rustflags."
        );
    }
}
