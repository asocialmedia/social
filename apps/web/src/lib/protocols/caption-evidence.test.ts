import { expect, test } from "bun:test";

import { parseCatalog } from "./caption-catalog";
import { measureCaptions, selectCaptionEvidence } from "./caption-evidence";
import type { CaptionCatalog } from "./caption-evidence";

function sparsePool(others: Float32Array) {
  return new Map(
    Array.from({ length: 40 }, (_, i) => [String(i), others] as const)
  );
}

test("a caption has to be specific both for the subject and among the competing labels", async () => {
  const key = crypto.randomUUID();
  const term = crypto.randomUUID();
  const others = new Float32Array([0, 0, 1]);
  const labels = sparsePool(others);
  labels.set(term, new Float32Array([1, 0, 0]));
  const samples = sparsePool(new Float32Array([0, 1, 0]));
  samples.set(key, new Float32Array([0.33, Math.sqrt(1 - 0.33 ** 2), 0]));
  const evidence = await measureCaptions(samples, labels);
  expect(evidence.size).toBe(1);
  expect(evidence.get(key)).toEqual([[term, 1]]);
  samples.set(key, new Float32Array([0.1, Math.sqrt(0.99), 0]));
  const weak = await measureCaptions(samples, labels);
  expect(weak.size).toBe(0);
  samples.set(key, new Float32Array([0.7, 0, 0.7]));
  const generic = await measureCaptions(samples, labels);
  expect(generic.size).toBe(0);
  const sparse = await measureCaptions(
    new Map([...samples].slice(0, 12)),
    labels
  );
  expect(sparse.size).toBe(0);
  const flat = await measureCaptions(sparsePool(others), labels);
  expect(flat.size).toBe(0);
});

test("public caption snapshots are bounded, dated and tied to a specific source revision", () => {
  const now = Date.now();
  const label = crypto.randomUUID();
  const other = crypto.randomUUID();
  const row = {
    id: "at://did:plc:fixture/app.bsky.feed.post/key",
    revision: "rev1",
    video: false,
  };
  const data: CaptionCatalog = {
    at: now,
    edges: [[label, [other]]],
    rows: [{ ...row, labels: [[label, 0.8]] }],
  };
  const raw = JSON.stringify(data);
  expect(parseCatalog(raw, now)).toEqual(data);
  expect(parseCatalog(raw, now - 10_000)).toBeNull();
  expect(parseCatalog(raw, now + 110_000)).toBeNull();
  expect(parseCatalog("not a catalog", now)).toBeNull();
  expect(parseCatalog(raw.replace("0.8", "2.0"), now)).toBeNull();
  const active = selectCaptionEvidence(data, [label.toUpperCase()], false);
  expect(active.related).toEqual([other]);
  expect(active.confidence(row)).toBe(0.8);
  expect(active.confidence({ ...row, revision: "edited" })).toBe(0);
  expect(selectCaptionEvidence(data, [label], true).candidates).toEqual([]);
  expect(selectCaptionEvidence(data, [other], false).candidates).toEqual([]);
  expect(selectCaptionEvidence(null, [label], false).candidates).toEqual([]);
});
