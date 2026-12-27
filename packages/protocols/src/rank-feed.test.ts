import { expect, test } from "bun:test";

import { encodeRankTask, nativeMomentumScore, rankSnapshot } from "./rank-feed";

const defaults = [30, 20, 15, 10, 10, 10, 5];

test.each([
  { raw: undefined, expected: defaults },
  { raw: "1,2,3,4,5,6,255", expected: [1, 2, 3, 4, 5, 6, 255] },
  { raw: "0,0,0,0,0,0,0", expected: defaults },
  { raw: "1,2,3,4,5,6", expected: defaults },
  { raw: "1,2,3,4,5,6,256", expected: defaults },
  { raw: "1,2,3,4,5,6,invalid", expected: defaults },
])("ranking task validates source weights $raw", ({ raw, expected }) => {
  const saved = process.env.ASM_FEED_WEIGHTS;
  try {
    if (raw === undefined) {
      delete process.env.ASM_FEED_WEIGHTS;
    } else {
      process.env.ASM_FEED_WEIGHTS = raw;
    }
    const { payload } = encodeRankTask(
      [{ post: { id: "post", authorId: "author" }, score: 1, sourceMask: 1 }],
      { pageSize: 1 }
    );
    expect(JSON.parse(payload)).toMatchObject({ weights: expected });
  } finally {
    if (saved === undefined) {
      delete process.env.ASM_FEED_WEIGHTS;
    } else {
      process.env.ASM_FEED_WEIGHTS = saved;
    }
  }
});

test("snapshot fallback shares the seven pool allocation and redistributes exhausted pools", () => {
  const saved = process.env.ASM_FEED_WEIGHTS;
  try {
    delete process.env.ASM_FEED_WEIGHTS;
    const candidates = Array.from({ length: 140 }, (_, index) => ({
      post: { id: String(index), authorId: String(index), pool: index % 7 },
      score: 140 - index,
      sourceMask: 2 ** (index % 7),
    }));
    const ranked = rankSnapshot(candidates, { pageSize: 20 });
    expect(
      defaults.map(
        (_, i) => ranked.slice(0, 20).filter((item) => item.pool === i).length
      )
    ).toEqual([6, 4, 3, 2, 2, 2, 1]);
    const sparse = candidates.map((entry, i) => ({
      ...entry,
      sourceMask: i === 0 ? 127 : i % 2,
    }));
    const ids = rankSnapshot(sparse, { pageSize: 20 }).map((item) => item.id);
    expect(new Set(ids).size).toBe(140);
    expect(ids.slice(0, 4)).toEqual(["0", "1", "3", "5"]);
  } finally {
    if (saved !== undefined) {
      process.env.ASM_FEED_WEIGHTS = saved;
    }
  }
});

test("native dispatch defers local scoring and preserves row alignment without identifiers", () => {
  const rows = ["private-z", "private-a"].map((id, index) => ({
    post: { id, authorId: id },
    features: Array.from({ length: 11 }, () => index),
    native: [1, index, 0, 0, 0] as const,
    get score(): number {
      throw new Error("should not score locally");
    },
  }));
  const { payload } = encodeRankTask(rows, { pageSize: 2 });
  expect(payload).not.toContain("private");
  expect(JSON.parse(payload).native).toEqual([
    [1, 1, 0, 0, 0],
    [1, 0, 0, 0, 0],
  ]);
});

test("native Trending sends bounded evidence and preserves local ordering and ties", () => {
  const signals = [
    [1, 1, 0, 0, 0, 0, 0, 0],
    [3, 7, 1, 0, 0, 0, 0, 0],
    [1200, 40, 3, 0, 0, 0, 0, 0],
    [1, 1, 0, 0, 0, 0, 0, 0],
  ] as const;
  const rows = signals
    .map((momentum, i) => ({
      post: { id: `opaque-${i}`, authorId: `private-${i}` },
      momentum,
      score: nativeMomentumScore(momentum),
    }))
    .toReversed();
  const config = { pageSize: 4, maxSingleAuthorShare: 1 };
  const { payload } = encodeRankTask(rows, config);
  expect(JSON.parse(payload).momentum).toEqual(signals);
  expect(payload).not.toMatch(/opaque-|private-/);
  expect(rankSnapshot(rows, config).map((p) => p.id)).toEqual([
    "opaque-1",
    "opaque-0",
    "opaque-3",
    "opaque-2",
  ]);
  expect(nativeMomentumScore([2, 0, 0, 1000, 0, 0, 0, 0])).toBeLessThan(
    nativeMomentumScore([2, 3, 2, 0, 0, 0, 0, 0])
  );
  expect(nativeMomentumScore([2, 0, 0, 0, 0, 1, 0, 0])).toBe(0);
});
