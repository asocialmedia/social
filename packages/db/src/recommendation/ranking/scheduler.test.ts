import { expect, test } from "bun:test";

import { rankSnapshot, encodeRankTask } from "@asm/protocols/discovery";

import { isPrivateScheduler, scheduleRanking } from "./scheduler";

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
