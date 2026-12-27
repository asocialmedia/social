import { expect, test } from "bun:test";

import {
  encodeRankTask,
  encodeWorldMixTask,
  findWorldClusters,
  mixWorldOrder,
  mixWorldSnapshot,
  rankSnapshot,
} from "@asm/protocols/discovery";

import {
  isPrivateScheduler,
  scheduleRanking,
  scheduleWorldMix,
} from "./scheduler";

const candidates = Array.from({ length: 300 }, (_, index) => ({
  post: {
    id: `private-post-${index}`,
    authorId: `author-${index % 7}`,
    semanticTags: [`topic-${index % 3}`],
    mediaKeys: [`media-${index % 37}`],
  },
  score: index % 41,
}));
const config = { pageSize: 20, maxSingleTopicShare: 0.45 };

test("anonymous distributed ranking matches local diversity across pages and collapses duplicates", async () => {
  const pool = [...candidates, ...candidates];
  let observed = "";
  const result = await scheduleRanking(pool, config, (payload) => {
    observed = payload;
    const { sorted } = encodeRankTask(pool, config);
    const index = new Map(sorted.map((entry, i) => [entry.post.id, i]));
    return Promise.resolve(
      rankSnapshot(pool, config).map((post) => index.get(post.id))
    );
  });
  expect(observed).not.toBe("");
  expect(observed).not.toMatch(/private-post|author-|topic-|media-/);
  expect(result).toEqual(rankSnapshot(candidates, config));
  expect(new Set(result.map((post) => post.id)).size).toBe(300);
});

test("stalls, duplicate indices and unavailable workers fall back to the same authorized pool", async () => {
  const expected = rankSnapshot(candidates, config);
  const stalled = Promise.withResolvers<null>();
  const repeated = Promise.resolve(Array.from({ length: 300 }, () => 0));
  const results = await Promise.all([
    scheduleRanking(candidates, config, () => stalled.promise),
    scheduleRanking(candidates, config, () => repeated),
    scheduleRanking(candidates, config, () => {
      throw new Error("offline");
    }),
  ]);
  for (const result of results) {
    expect(result).toEqual(expected);
  }
});

test("small feeds need no remote worker", async () => {
  const result = await scheduleRanking(candidates.slice(0, 10), config, () => {
    throw new Error("unexpected dispatch");
  });
  expect(result).toHaveLength(10);
});

test("private scheduler HTTP stays on the local Dokploy route", () => {
  expect(
    isPrivateScheduler(new URL("http://asm-scheduler-router-beta-abc123:3016"))
  ).toBe(true);
  expect(
    isPrivateScheduler(
      new URL("http://asm-scheduler-beta-abc123.example.org:3016")
    )
  ).toBe(false);
  expect(
    isPrivateScheduler(new URL("http://asm-scheduler-beta-abc123:8080"))
  ).toBe(false);
});

test("scheduleWorldMix matches local fallback and cluster leads on tied candidates", async () => {
  const tiedPool = Array.from({ length: 32 }, (_, index) => {
    let id = `post-m-${index}`;
    let authorId = `out-${index}`;
    if (index === 0) {
      id = "post-z";
      authorId = "quanta";
    } else if (index === 1) {
      id = "post-a";
      authorId = "nasa";
    }
    return {
      ageHours: 2,
      baseScore: 1,
      category: index < 2 ? "Science" : `Category-${index % 6}`,
      engagement: 0,
      hasImage: true,
      hasSummary: true,
      post: {
        authorId,
        id,
        mediaKeys: [],
        semanticTags: [],
      },
      simhash:
        index < 2
          ? ([0xaa_bb_cc_dd, 0x11_22_33_44] as const)
          : ([0, 0] as const),
    };
  });
  const mixConfig = { pageSize: 18 };
  const remote = await scheduleWorldMix(tiedPool, mixConfig, undefined, () => {
    const { sorted } = encodeWorldMixTask(tiedPool, mixConfig);
    return Promise.resolve(mixWorldOrder(sorted));
  });
  const fallback = await scheduleWorldMix(
    tiedPool,
    mixConfig,
    undefined,
    () => {
      throw new Error("offline");
    }
  );
  expect(remote).toEqual(fallback);
  expect(fallback).toEqual(mixWorldSnapshot(tiedPool));
  expect(findWorldClusters(tiedPool).has("post-a")).toBe(true);
});
