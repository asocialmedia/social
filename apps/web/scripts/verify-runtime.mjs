// Run from the assembled image. A healthy static asset does not exercise the
// runtime configuration that next start uses for streamed pages and images.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const { PHASE_PRODUCTION_SERVER } = require("next/constants");
const loadConfig = require("next/dist/server/config").default;
const web = path.resolve(import.meta.dirname, "..");
const runtime = await loadConfig(PHASE_PRODUCTION_SERVER, web, {
  silent: true,
});
const manifest = path.join(web, runtime.distDir, "required-server-files.json");
const { config } = JSON.parse(await readFile(manifest, "utf-8"));
assert.equal(
  config.supportsImmutableAssets,
  true,
  "Expected immutable web assets"
);
assert.equal(
  runtime.supportsImmutableAssets,
  config.supportsImmutableAssets,
  "Runtime and build disagree on immutable asset URLs"
);
assert.equal(
  runtime.deploymentId ?? "",
  config.deploymentId ?? "",
  "Runtime and build deployment IDs do not match"
);
