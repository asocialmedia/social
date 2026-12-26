import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

export default defineConfig({
  ...ultracite,
  ignorePatterns: [
    ...ultracite.ignorePatterns,
    "Cargo.toml",
    "services/*/Cargo.toml",
    "crates/*/Cargo.toml",
    ".cargo/config.toml",
    "rust-toolchain.toml",
    "bacon.toml",
    "taplo.toml",
    ".cursor/skills/**",
    ".devin/skills/**",
    "packages/db/prisma/migrations/snapshots/**",
  ],
});
