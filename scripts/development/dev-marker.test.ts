import { test, expect } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { readDevMarker } from "./dev-marker";

test("bootstrap preserves the existing marker and never replaces a newer cache", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "asm-marker-"));
  const legacy = path.join(root, ".dev-init");
  try {
    expect(await readDevMarker(root)).toBeNull();
    await writeFile(legacy, "original");
    expect(await readDevMarker(root)).toBe("original");
    expect(await Bun.file(legacy).exists()).toBe(false);
    await writeFile(legacy, "stale");
    expect(await readDevMarker(root)).toBe("original");
    expect(await Bun.file(legacy).exists()).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
