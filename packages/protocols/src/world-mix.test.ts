// oxlint-disable no-bitwise -- Hamming distance popcount uses bitwise math.
import { expect, test } from "bun:test";

import {
  encodeWorldMixTask,
  findWorldClusters,
  headlineSimhash,
  keywordTopicKeys,
  mixWorldOrder,
  mixWorldSnapshot,
} from "./world-mix";
import type { WorldMixCandidate, WorldRotationState } from "./world-mix";
import parityFixture from "./world-mix-parity.json";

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

function popcount(value: number): number {
  let n = value >>> 0;
  let count = 0;
  while (n) {
    n &= n - 1;
    count += 1;
  }
  return count;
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

test("keywordTopicKeys extracts deterministic stopword-filtered hashes for untagged outlets", () => {
  const keys = keywordTopicKeys(
    "OpenAI releases new reasoning model after months of testing"
  );
  expect(keys).toHaveLength(2);
  expect(keys[0]?.startsWith("kw:")).toBe(true);
  expect(keys).toEqual(
    keywordTopicKeys(
      "OpenAI releases new reasoning model after months of testing"
    )
  );
});

test("findWorldClusters detects multi-outlet corroboration and picks one lead", () => {
  const candidates: WorldMixCandidate[] = [
    makeCandidate({
      ageHours: 2,
      authorId: "bbc",
      category: "World",
      id: "lead",
      simhash: [0xaa_bb_cc_dd, 0x11_22_33_44],
    }),
    makeCandidate({
      ageHours: 3,
      authorId: "npr",
      category: "World",
      id: "dup-1",
      simhash: [0xaa_bb_cc_dd, 0x11_22_33_45],
    }),
    makeCandidate({
      ageHours: 4,
      authorId: "guardian",
      category: "World",
      id: "dup-2",
      simhash: [0xaa_bb_cc_dd, 0x11_22_33_47],
    }),
    makeCandidate({
      ageHours: 1,
      authorId: "quanta",
      category: "Science",
      id: "other",
      simhash: [0x55_55_00_00, 0x99_99_88_88],
    }),
  ];
  const clusters = findWorldClusters(candidates);
  expect(clusters.get("lead")).toEqual(["npr", "guardian"]);
  expect(clusters.has("other")).toBe(false);
});

test("findWorldClusters and mixWorldSnapshot break ties identically regardless of input order", () => {
  const a = makeCandidate({
    ageHours: 2,
    authorId: "bbc",
    category: "World",
    id: "a",
    simhash: [0xaa_bb_cc_dd, 0x11_22_33_44],
  });
  const b = makeCandidate({
    ageHours: 2,
    authorId: "npr",
    category: "World",
    id: "b",
    simhash: [0xaa_bb_cc_dd, 0x11_22_33_44],
  });
  expect(mixWorldSnapshot([b, a])).toEqual(mixWorldSnapshot([a, b]));
  expect(mixWorldSnapshot([b, a])[0]?.id).toBe("a");
  expect([...findWorldClusters([b, a]).entries()]).toEqual([
    ...findWorldClusters([a, b]).entries(),
  ]);
  expect(findWorldClusters([b, a]).get("a")).toEqual(["npr"]);
});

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

test("encodeWorldMixTask sends only dense IDs, numeric signals, and rotation pairs", () => {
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
    { pageSize: 18 },
    { recentCategories: { Design: 2 }, recentOutlets: { dezeen: 3 } }
  );
  expect(sorted.map((item) => item.post.id)).toEqual(["a", "b"]);
  const parsed = JSON.parse(payload) as {
    config: { pageSize: number };
    rows: [number, number[], number[]][];
    world: {
      recent_categories?: [number, number][];
      recent_outlets?: [number, number][];
      signals: unknown[][];
    };
  };
  expect(parsed.config.pageSize).toBe(18);
  expect(parsed.rows).toHaveLength(2);
  expect(parsed.world.signals[1]?.[5]).toBe(0xaa_bb_cc_dd);
  expect(parsed.world.signals[1]?.[6]).toBe(0x11_22_33_44);
  expect(parsed.world.recent_outlets).toEqual([[0, 3]]);
  expect(parsed.world.recent_categories).toEqual([[0, 2]]);
  expect(payload).not.toContain("quanta");
  expect(payload).not.toContain("dezeen");
});

test("mixWorldOrder matches the shared Rust↔TS parity fixture identically", () => {
  const { expected, task } = parityFixture as unknown as {
    expected: number[];
    task: {
      rows: [number, number[], number[]][];
      world: {
        recent_categories?: [number, number][];
        recent_outlets?: [number, number][];
        signals: [
          number,
          number,
          number,
          boolean,
          boolean,
          number,
          number,
          number,
        ][];
      };
    };
  };
  const candidates: WorldMixCandidate[] = task.rows.map(
    ([outlet, tags, media], index) => {
      const signal = task.world.signals[index];
      if (!signal) {
        throw new Error("Fixture signal missing");
      }
      return {
        ageHours: signal[0],
        baseScore: signal[1],
        category: String(signal[2]),
        engagement: signal[7],
        hasImage: signal[3],
        hasSummary: signal[4],
        post: {
          authorId: String(outlet),
          id: String(index),
          mediaKeys: media.map(String),
          semanticTags: tags.map(String),
        },
        simhash: [signal[5], signal[6]],
      };
    }
  );
  const rotation: WorldRotationState = {
    recentCategories: Object.fromEntries(
      (task.world.recent_categories ?? []).map(([k, v]) => [String(k), v])
    ),
    recentOutlets: Object.fromEntries(
      (task.world.recent_outlets ?? []).map(([k, v]) => [String(k), v])
    ),
  };
  expect(mixWorldOrder(candidates, rotation)).toEqual(expected);
});
