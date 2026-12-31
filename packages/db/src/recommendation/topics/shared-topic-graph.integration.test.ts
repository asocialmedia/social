import { afterAll, expect, test } from "bun:test";

import { redis } from "../../redis";
import {
  cleanTopics,
  directTopicNeighbors,
  loadSharedTopicGraph,
  recordSharedTopicRelations,
} from "./shared-topic-graph";
import {
  learnInventory,
  observeAudience,
  prepareTopicOrder,
  topicOrders,
} from "./topic-learning";

const namespace = `test:topic-graph:${crypto.randomUUID()}:`;
afterAll(async () => {
  const keys = await redis.keys(`${namespace}*`);
  if (keys.length) {
    await redis.del(...keys);
  }
  redis.disconnect();
});

test("topic normalization trims long edge runs and preserves internal separators", () => {
  const padding = "-".repeat(100_000);
  expect(cleanTopics([`${padding}Ｆoo--日本語${padding}`])).toEqual([
    "foo--日本語",
  ]);
  expect(
    cleanTopics([padding, "Foo--日本語", "  Déjà vu!", `x${padding}y`])
  ).toEqual(["foo--日本語", "déjà-vu"]);
});

test("independent graph instances share Unicode relations and replay does not double-count", async () => {
  await recordSharedTopicRelations(
    ["日本語", "हिन्दी", "photography"],
    "document",
    namespace
  );
  await recordSharedTopicRelations(
    ["photography", "日本語", "हिन्दी"],
    "document",
    namespace
  );
  const untrusted = await loadSharedTopicGraph(["日本語"], namespace);
  expect(
    untrusted.spreadingActivation({ 日本語: 1 })["photography"]
  ).toBeUndefined();
  await recordSharedTopicRelations(
    ["日本語", "हिन्दी", "photography"],
    "document-two",
    namespace
  );
  await recordSharedTopicRelations(
    ["日本語", "हिन्दी", "photography"],
    "document-three",
    namespace
  );
  const first = await loadSharedTopicGraph(["日本語"], namespace);
  const second = await loadSharedTopicGraph(["日本語"], namespace);
  expect(first).not.toBe(second);
  expect(
    second.spreadingActivation({ 日本語: 1 })["photography"]
  ).toBeGreaterThan(0);
  const weight = await redis.zscore(
    `${namespace}neighbors:${encodeURIComponent("日本語")}`,
    "photography"
  );
  expect(Number(weight)).toBe(3);
});

test("shared topic neighborhoods stay bounded as unrelated documents accumulate", async () => {
  await Promise.all(
    Array.from({ length: 60 }, (_, index) =>
      recordSharedTopicRelations(
        ["bounded-root", `neighbor-${index}`],
        `bounded-${index}`,
        namespace
      )
    )
  );
  expect(await redis.zcard(`${namespace}neighbors:bounded-root`)).toBe(40);
  expect(await redis.ttl(`${namespace}neighbors:bounded-root`)).toBeGreaterThan(
    0
  );
});

test("only well supported direct edges expand a selected subject", async () => {
  await Promise.all(
    Array.from({ length: 5 }, (_, index) =>
      Promise.all([
        recordSharedTopicRelations(
          ["violin restoration", "luthier"],
          `violin-${index}`,
          namespace
        ),
        recordSharedTopicRelations(
          ["luthier", "guitar"],
          `guitar-${index}`,
          namespace
        ),
        recordSharedTopicRelations(
          ["violin restoration", "politics"],
          "repeat",
          namespace
        ),
      ])
    )
  );
  const graph = await loadSharedTopicGraph(
    ["violin restoration", "politics"],
    namespace
  );
  expect(directTopicNeighbors(graph, ["Violin restoration"])).toEqual([
    "luthier",
  ]);
});

test("background clustering sends numeric contexts and only aggregated audience overlap", async () => {
  const root = "unseenroot";
  await Promise.all(
    Array.from({ length: 7 }, (_, i) =>
      Promise.all([
        recordSharedTopicRelations(
          [root, "first", "second"],
          `train-${i}`,
          namespace
        ),
        observeAudience(`reader-${i}`, [root, "first"], namespace),
        observeAudience("single-reader", [root, "second"], namespace),
      ])
    )
  );
  const ok = await prepareTopicOrder(
    root,
    namespace,
    (payload, signal, background) => {
      expect(background).toBe(true);
      expect(signal.aborted).toBe(false);
      expect(payload).not.toContain(root);
      expect(payload).not.toContain("reader");
      const task = JSON.parse(payload);
      expect(
        task.neighborhood.evidence.map((pair: number[]) => pair[1]).toSorted()
      ).toEqual([0, 7]);
      return Promise.resolve([1, 0]);
    }
  );
  expect(ok).toBe(true);
  expect(await prepareTopicOrder(root, namespace)).toBe(false);
  const orders = await topicOrders([root], namespace);
  const graph = await loadSharedTopicGraph([root], namespace);
  expect(directTopicNeighbors(graph, [root], orders)).toEqual(
    directTopicNeighbors(graph, [root]).toReversed()
  );
  expect(
    directTopicNeighbors(graph, [root], new Map([[root, ["injected"]]]))
  ).not.toContain("injected");
});

test("contributions lose half their weight after thirty days", async () => {
  await recordSharedTopicRelations(["decayroot", "oldtopic"], "old", namespace);
  await redis.zadd(
    `${namespace}nodes`,
    Date.now() - 30 * 86_400_000,
    `${namespace}neighbors:decayroot`
  );
  const dormant = await loadSharedTopicGraph(["decayroot"], namespace, 0);
  expect(dormant.getNeighbors("decayroot")[0]?.weight).toBeCloseTo(0.5);
  await recordSharedTopicRelations(["decayroot", "fresh"], "fresh", namespace);
  expect(
    Number(await redis.zscore(`${namespace}neighbors:decayroot`, "oldtopic"))
  ).toBeCloseTo(0.5);
});

test("inventory learning skips invalidated, malformed and restricted records", async () => {
  const scope = `${namespace}inventory`;
  const did = "did:plc:inventoryfixture";
  const url = `https://bsky.app/profile/${did}`;
  const now = Date.now();
  await Promise.all(
    ["eligible", "removed", "restricted", "malformed"].map(async (label) => {
      const id = `at://${did}/app.bsky.feed.post/${label}`;
      const value = JSON.stringify({
        author: {
          displayName: "Fixture",
          handle: "fixture.bsky.social",
          id: did,
          labels: [],
          source: "bluesky",
          upstreamCounts: {},
          url,
        },
        createdAt: new Date(now).toISOString(),
        id,
        indexedAt: new Date(now).toISOString(),
        labels: label === "restricted" ? ["!hide"] : [],
        languages: ["en"],
        media: [],
        revision: "cid",
        segments: [{ text: label }],
        source: "bluesky",
        tags: ["unknownroot", label],
        text: label,
        upstreamCounts: { likes: 1, quotes: 0, replies: 0, reposts: 0 },
        url: `${url}/post/${label}`,
      });
      await redis.hset(
        `${scope}:posts`,
        id,
        label === "malformed" ? "{" : value
      );
      await redis.zadd(`${scope}:learning`, now, id);
      if (label === "removed") {
        await redis.hset(`${scope}:invalidated`, id, now);
      }
    })
  );
  await learnInventory(scope, namespace);
  expect(
    await redis.zrange(`${namespace}neighbors:unknownroot`, 0, -1)
  ).toEqual(["eligible"]);
  expect(await redis.zcard(`${scope}:learning`)).toBe(0);
});

test("frequent terms lose retrieval priority when their evidence spans unrelated subjects", async () => {
  await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      recordSharedTopicRelations(
        ["pottery", "stoneware", "commonword"],
        `clay-${i}`,
        namespace
      )
    )
  );
  await Promise.all(
    Array.from({ length: 60 }, (_, i) =>
      recordSharedTopicRelations(
        ["commonword", `unrelated-${i}`],
        `other-${i}`,
        namespace
      )
    )
  );
  const graph = await loadSharedTopicGraph(["pottery"], namespace);
  expect(directTopicNeighbors(graph, ["pottery"])).toEqual(["stoneware"]);
  expect(
    graph.getNeighbors("pottery").find((edge) => edge.id === "commonword")
      ?.weight
  ).toBeLessThan(3);
});
