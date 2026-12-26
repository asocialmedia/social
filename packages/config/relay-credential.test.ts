import { expect, test } from "bun:test";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";

import { relayCredential } from "./relay-credential";

test("relay credential files rotate atomically and never fall back on configuration errors", async () => {
  const dir = await mkdtemp(nodePath.join(tmpdir(), "asm-credential-"));
  const path = nodePath.join(dir, "current");
  const next = nodePath.join(dir, "new");
  const old = "a".repeat(32);
  const fresh = "b".repeat(128);
  try {
    expect(await relayCredential(old)).toBe(old);
    expect(await relayCredential()).toBeNull();
    expect(await relayCredential(undefined, dir)).toBeNull();
    expect(await relayCredential(undefined, path)).toBeNull();
    await writeFile(path, `${old}\n`);
    expect(await relayCredential(undefined, path)).toBe(old);
    expect(await relayCredential(old, path)).toBeNull();
    expect(await relayCredential("", path)).toBeNull();
    await writeFile(next, `${fresh}\r\n`);
    await rename(next, path);
    expect(await relayCredential(undefined, path)).toBe(fresh);
    await writeFile(path, `${fresh}a`);
    expect(await relayCredential(undefined, path)).toBeNull();
    await writeFile(path, fresh.repeat(80));
    expect(await relayCredential(undefined, path)).toBeNull();
    await writeFile(path, `${old}\n${fresh}`);
    expect(await relayCredential(undefined, path)).toBeNull();
    expect(await relayCredential(`${old}\n`)).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
