// oxlint-disable no-bitwise -- Hamming distance popcount uses bitwise math.
import { expect, test } from "bun:test";

import {
  encodeWorldMixTask,
  headlineSimhash,
  mixWorldSnapshot,
} from "./world-mix";
import type { WorldMixCandidate } from "./world-mix";

function makeCandidate(
  overrides: Partial<WorldMixCandidate> & {
    id: string;
    authorId: string;
    category: string;
  }
): WorldMixCandidate {
  const { id, authorId, category, ...rest } = overrides;
  return {
    ageHours: 2,
    baseScore: 1,
    category,
    engagement: 0,
    hasImage: true,
    hasSummary: true,
    post: { authorId, id, mediaKeys: [], semanticTags: [] },
    simhash: [0, 0],
    ...rest,
  };
}

test("headlineSimhash matches near-duplicate breaking headlines and skips short ones", () => {
  expect(headlineSimhash("Short title")).toEqual([0, 0]);
  const a = headlineSimhash(
    "SpaceX launches Starship orbital test flight from Texas"
  );
  const b = headlineSimhash(
    "SpaceX launches Starship orbital test flight from Texas today"
  );
  const c = headlineSimhash(
    "New ceramic electrolyte cuts solid state battery charging time"
  );
  expect(a).not.toEqual([0, 0]);
  const distAB = popcount((a[0] ^ b[0]) >>> 0) + popcount((a[1] ^ b[1]) >>> 0);
  const distAC = popcount((a[0] ^ c[0]) >>> 0) + popcount((a[1] ^ c[1]) >>> 0);
  expect(distAB).toBeLessThanOrEqual(10);
  expect(distAC).toBeGreaterThan(10);
});

function popcount(value: number): number {
  let n = value >>> 0;
  let count = 0;
  while (n) {
    n &= n - 1;
    count += 1;
  }
  return count;
}

test("mixWorldSnapshot prevents bursty outlets and categories from dominating page 1", () => {
  const candidates: WorldMixCandidate[] = [
    ...Array.from({ length: 12 }, (_, i) =>
      makeCandidate({
        ageHours: 0.5 + i * 0.1,
        authorId: "bbcsport",
        category: "Sports",
        id: `sport-${i}`,
      })
    ),
    makeCandidate({
      ageHours: 4,
      authorId: "quanta",
      category: "Science",
      id: "quanta-1",
    }),
    makeCandidate({
      ageHours: 4.5,
      authorId: "pitchfork",
      category: "Music",
      id: "pitchfork-1",
    }),
    makeCandidate({
      ageHours: 5,
      authorId: "dezeen",
      category: "Design",
      id: "dezeen-1",
    }),
    makeCandidate({
      ageHours: 5.5,
      authorId: "thehindu",
      category: "India",
      id: "hindu-1",
    }),
    makeCandidate({
      ageHours: 6,
      authorId: "colossal",
      category: "Art",
      id: "colossal-1",
    }),
  ];
  const ordered = mixWorldSnapshot(candidates);
  expect(ordered).toHaveLength(candidates.length);
  const firstSix = new Set(ordered.slice(0, 6).map((post) => post.authorId));
  expect(firstSix.size).toBe(6);
  for (let i = 1; i < 6; i += 1) {
    expect(ordered[i]?.authorId).not.toBe(ordered[i - 1]?.authorId);
  }
});

test("encodeWorldMixTask sends only dense IDs and numeric signals matching Rust contract", () => {
  const { payload, sorted } = encodeWorldMixTask(
    [
      makeCandidate({
        authorId: "quanta",
        category: "Science",
        id: "b",
        simhash: [0xaa_bb_cc_dd, 0x11_22_33_44],
      }),
      makeCandidate({
        authorId: "dezeen",
        category: "Design",
        id: "a",
      }),
    ],
    { pageSize: 18 }
  );
  expect(sorted.map((item) => item.post.id)).toEqual(["a", "b"]);
  const parsed = JSON.parse(payload) as {
    config: { pageSize: number };
    rows: [number, number[], number[]][];
    world: { signals: unknown[][] };
  };
  expect(parsed.config.pageSize).toBe(18);
  expect(parsed.rows).toHaveLength(2);
  expect(parsed.world.signals).toHaveLength(2);
  expect(parsed.world.signals[1]?.[5]).toBe(0xaa_bb_cc_dd);
  expect(parsed.world.signals[1]?.[6]).toBe(0x11_22_33_44);
  expect(payload).not.toContain("quanta");
  expect(payload).not.toContain("dezeen");
});
