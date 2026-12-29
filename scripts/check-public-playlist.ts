import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";

const [url, previous] = process.argv.slice(2);
assert(url, "Provide a public HLS master URL and optionally the previous ETag");
const target = new URL(url);
assert(target.pathname.endsWith("/master.m3u8"));
const read = async (validator?: string) => {
  const started = performance.now();
  const headers = new Headers({ "cache-control": "no-cache" });
  if (validator) {
    headers.set("if-none-match", validator);
  }
  const response = await fetch(target, {
    headers,
    signal: AbortSignal.timeout(15_000),
    redirect: "error",
  });
  const bytes = new Uint8Array(await response.arrayBuffer());
  const etag = response.headers.get("etag");
  const cache = response.headers.get("cache-control");
  assert(cache?.includes("public") && cache.includes("no-cache"));
  assert(etag);
  return {
    etag,
    bytes,
    status: response.status,
    ms: Math.round(performance.now() - started),
  };
};
const current = await read(previous);
assert.equal(current.status, 200);
const hash = createHash("sha256").update(current.bytes).digest("hex");
assert.equal(current.etag.replace(/^W\//u, ""), '"' + hash + '"');
assert.notEqual(current.etag, previous);
const text = new TextDecoder().decode(current.bytes);
assert(text.startsWith("#EXTM3U"));
const levels = text.match(/^#EXT-X-STREAM-INF:/gm)?.length;
assert(levels);
const unchanged = await read(current.etag);
assert.equal(
  unchanged.status,
  304,
  "Check for an upgrade during the probe and rerun against the completed ladder"
);
assert.equal(
  unchanged.etag.replace(/^W\//u, ""),
  current.etag.replace(/^W\//u, "")
);
assert.equal(unchanged.bytes.length, 0);
console.log(
  JSON.stringify({
    levels,
    masterMs: current.ms,
    revalidationMs: unchanged.ms,
    bytes: current.bytes.length,
    previousSupplied: Boolean(previous),
  })
);
