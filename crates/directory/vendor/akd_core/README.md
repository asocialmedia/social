# AKD core dependency patch

Source is the [published akd_core 0.13.1 crate](https://crates.io/crates/akd_core/0.13.1) from [Meta AKD](https://github.com/meta/akd/tree/eccacc1a792e189a57f95e7acb8648c07be84eb0/akd_core). Both upstream licenses are included.

The Cargo manifest selects curve25519-dalek 5.1 and ed25519-dalek 3 with the upstream feature set. The benchmark target and registry packaging preamble are omitted. Block comments in the source were converted to line comments. No cryptographic algorithm was changed.

Remove this directory and the root Cargo patch once a compatible upstream release uses the fixed dependencies. Check the lockfile with cargo audit, then run the relay, witness and saved-proof compatibility tests.

For the upstream library tests, copy this directory outside the workspace and run `cargo test --lib --features public_tests,whatsapp_v1` there. The public test feature supplies the shared configuration macros. The application builds use the root lockfile.
