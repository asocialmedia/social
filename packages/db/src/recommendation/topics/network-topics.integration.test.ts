import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import prisma, { closePrisma } from "../../prisma";
import { redis } from "../../redis";
import { SHARED_TOPIC_GRAPH_PREFIX } from "./shared-topic-graph";

const redisKeys = new Set(
  [
    "Arbitrary root",
    "First child",
    "Uncached branch",
    "Legacy anime",
    "Shared hydrated scope",
  ].map(
    (topic) =>
      `rec:topic-taxonomy:v4:browse:${createHash("sha256").update(topic.toLowerCase()).digest("hex")}`
  )
);
const related = new Map<string, string[]>([
  ["Arbitrary root", ["First child", "Second child"]],
  ["First child", ["Nested subject"]],
]);
let requests = 0;

const originalFetch = globalThis.fetch;
globalThis.fetch = Object.assign(
  async (input: string | URL | Request) => {
    await Promise.resolve();
    requests += 1;
    const url = new URL(String(input));
    if (url.searchParams.get("prop") === "pageprops") {
      return Response.json({
        query: { pages: [{ title: url.searchParams.get("titles") }] },
      });
    }
    if (url.searchParams.get("list") === "search") {
      const key =
        url.searchParams.get("srsearch")?.replace("morelike:", "") ?? "";
      return Response.json({
        query: { search: (related.get(key) ?? []).map((title) => ({ title })) },
      });
    }
    return Response.json({ query: { categorymembers: [] } });
  },
  { preconnect: originalFetch.preconnect }
);
async function cacheReads() {
  const stats = await redis.info("commandstats");
  return Number(
    /cmdstat_get:calls=(?<calls>\d+)/u.exec(stats)?.groups?.calls ?? 0
  );
}

const { knowledgeTopicPage, networkTopicCatalog, networkTopicScope } =
  await import("./network-topics");
afterAll(async () => {
  globalThis.fetch = originalFetch;
  try {
    await redis.del(...redisKeys);
  } finally {
    redis.disconnect();
    await closePrisma();
  }
});

test("a cold feed has exact interests and never triggers provider reads", async () => {
  const scope = await networkTopicScope(["Unseen subject"], []);
  expect(scope.interests["Unseen subject"]).toEqual(["unseen subject"]);
  expect(requests).toBe(0);
});

test("on-demand expansion changes the scope through cached descendants without widening exclusions", async () => {
  await knowledgeTopicPage({ parent: "Arbitrary root" });
  await knowledgeTopicPage({ parent: "First child" });
  const first = await networkTopicScope(["Arbitrary root"], ["Arbitrary root"]);
  expect(first.interests["Arbitrary root"]).toContain("nested subject");
  expect(first.avoided["Arbitrary root"]).toEqual(["arbitrary root"]);
});

test("concurrent requests share upstream work and cached topic data", async () => {
  const before = requests;
  await Promise.all([
    knowledgeTopicPage({ parent: "Uncached branch" }),
    knowledgeTopicPage({ parent: "Uncached branch" }),
  ]);
  expect(requests - before).toBe(3);
});

test("legacy cached categories cannot bypass the current provider filter", async () => {
  const root = "Legacy anime";
  related.set(root, ["Anime series", "HTTP redirects"]);
  const digest = createHash("sha256").update(root.toLowerCase()).digest("hex");
  const oldKey = `rec:topic-taxonomy:v3:browse:${digest}`;
  const legacy = JSON.stringify({
    aliases: [],
    items: [
      {
        aliases: [],
        id: "Category:Anime and manga redirects",
        label: "Anime and manga redirects",
        source: "wikimedia",
      },
    ],
    parent: root,
    partial: false,
    relatedTerms: ["anime and manga redirects"],
  });
  redisKeys.add(oldKey);
  await redis.set(oldKey, legacy, "EX", 60);
  const before = requests;
  const page = await knowledgeTopicPage({ parent: root });
  expect(requests - before).toBe(3);
  expect(page.items.map((item) => item.label)).toEqual([
    "Anime series",
    "HTTP redirects",
  ]);
  expect(await redis.get(oldKey)).toBe(legacy);
  const warmRequests = requests;
  expect(await knowledgeTopicPage({ parent: root })).toEqual(page);
  expect(requests).toBe(warmRequests);
  const scope = await networkTopicScope([root], []);
  expect(scope.related?.[root]).not.toContain("anime and manga redirects");
  expect(scope.related?.[root]).toContain("http redirects");
});

test("autocomplete mixes real ASM tags and observed network subjects", async () => {
  const userId = crypto.randomUUID();
  const postId = crypto.randomUUID();
  const tagId = crypto.randomUUID();
  const nodes = `${SHARED_TOPIC_GRAPH_PREFIX}nodes`;
  const observed = `${SHARED_TOPIC_GRAPH_PREFIX}neighbors:Live%20Bluesky%20subject`;
  try {
    await prisma.orm.public.Users.create({
      displayName: userId,
      id: userId,
      username: userId,
    });
    await prisma.orm.public.Posts.create({
      content: "Topic fixture",
      id: postId,
      userId,
    });
    await prisma.orm.public.Tag.create({
      id: tagId,
      name: "Local ASM subject",
    });
    await prisma.orm.public.PostToTag.create({ a: postId, b: tagId });
    await redis.zadd(nodes, Date.now(), observed);
    const matches = await networkTopicCatalog("subject");
    expect(matches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: "Live Bluesky subject",
          source: "observed",
        }),
        expect.objectContaining({ label: "Local ASM subject", source: "asm" }),
      ])
    );
  } finally {
    await redis.zrem(nodes, observed);
    await prisma.orm.public.Tag.where({ id: tagId }).deleteAndCount();
    await prisma.orm.public.Users.where({ id: userId }).deleteAndCount();
  }
});

test("a thousand settings readers share one hydrated topic scope instead of rebuilding taxonomy per account", async () => {
  const before = requests;
  const reads = await cacheReads();
  const scopes = await Promise.all(
    Array.from({ length: 1000 }, () =>
      networkTopicScope(["Shared hydrated scope"], [], true)
    )
  );
  expect(scopes.every((scope) => scope === scopes[0])).toBe(true);
  expect(requests - before).toBe(3);
  expect((await cacheReads()) - reads).toBeLessThan(10);
  const warmReads = await cacheReads();
  await networkTopicScope(["Shared hydrated scope"], [], true);
  expect(await cacheReads()).toBe(warmReads);
});
