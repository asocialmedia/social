import { afterAll, expect, test } from "bun:test";

import Redis from "ioredis";

import { inventoryPost } from "./discovery-fixtures";
import { DiscoveryInventory, RedisInventoryStore } from "./discovery-inventory";
import { discoveryInventoryRetentionMs } from "./discovery-inventory-store";
import { MemoryDiscoveryStore } from "./discovery-store";

const redisUrl = process.env.REDIS_URL;
if (process.env.ASM_TEST_CONTAINERS !== "1" || !redisUrl) {
  throw new Error("Run inventory tests with bun run test --integration.");
}
const scope = `asm:protocols:{inventory-test:${crypto.randomUUID()}}`;
const redis = new Redis(redisUrl, {
  maxRetriesPerRequest: 1,
});
const store = new RedisInventoryStore(redis, scope);
afterAll(async () => {
  await redis.del(
    ...[
      "posts",
      "time",
      "sizes",
      "bytes",
      "invalidated",
      "invalidated-time",
      "learning",
      "generation",
      "changes",
    ].map((suffix) => `${scope}:${suffix}`)
  );
  await redis.quit();
});

test("validated inventory survives a slow warmup cycle while deletion fences remain immediate", async () => {
  const post = inventoryPost(900, "retention-regression");
  await store.put([post], Date.now() - 180_000);
  expect(await redis.zscore(`${scope}:learning`, post.id)).toBeTruthy();
  const retained = await store.read([post.id]);
  expect(retained.map((item) => item.id)).toEqual([post.id]);
  await store.invalidate(post.id);
  expect(await store.read([post.id])).toEqual([]);
});

test("late hydration cannot overwrite a newer source snapshot", async () => {
  const post = inventoryPost(901, "older-snapshot");
  const updated = { ...post, revision: "newer" };
  const now = Date.now();
  await store.put([updated], now);
  await store.put([post], now - 1000);
  expect(await store.read([post.id])).toEqual([updated]);
});

test("real Redis inventory serves isolated personas and video/engagement gates without any upstream client", async () => {
  const posts = Array.from({ length: 65 }, (_, index) =>
    inventoryPost(
      index,
      index < 50 ? "TypeScript" : "astronomy",
      index === 0 ? 0 : 20
    )
  );
  await store.put(posts.slice(0, 50), Date.now());
  await store.put(posts.slice(50), Date.now());
  const inventory = new DiscoveryInventory(store, new MemoryDiscoveryStore());
  const first = await inventory.read(
    "personalized",
    undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  expect(first?.items).toHaveLength(20);
  expect(first?.items.every((post) => post.text.includes("TypeScript"))).toBe(
    true
  );
  const next = await inventory.read(
    "personalized",
    first?.cursor ?? undefined,
    "en",
    ["TypeScript"],
    "all"
  );
  expect(next?.items).toHaveLength(20);
  expect(
    next?.items.some((post) => first?.items.some((old) => old.id === post.id))
  ).toBe(false);
  expect(
    await inventory.read(
      "personalized",
      first?.cursor ?? undefined,
      "en",
      ["astronomy"],
      "all"
    )
  ).toBeNull();
  const other = await inventory.read(
    "latest",
    undefined,
    "en",
    ["astronomy"],
    "all"
  );
  expect(other?.items).toHaveLength(15);
  const trending = await inventory.read(
    "trending",
    undefined,
    "en",
    ["TypeScript"],
    "video"
  );
  expect(
    trending?.items.every(
      (post) =>
        post.upstreamCounts.likes === 20 &&
        post.media.some((media) => media.type === "video")
    )
  ).toBe(true);
  expect(trending?.items.some((post) => post.id === posts[0]?.id)).toBe(false);
  expect(
    await inventory.read("latest", undefined, "ja", ["TypeScript"], "all")
  ).toBeNull();
});

test("deletion/author opt-out fences stale hydration and cached continuation pages across replicas", async () => {
  const staleAt = Date.now() - 1000;
  const post = inventoryPost(400, "deletion-check");
  await store.put([post], staleAt);
  const replica = new RedisInventoryStore(redis, scope);
  await replica.invalidate(post.id);
  await store.put([post], staleAt);
  expect(await store.read([post.id])).toEqual([]);
  const authorPost = inventoryPost(401, "deletion-check");
  await store.put([authorPost], staleAt);
  await replica.invalidate(authorPost.author.id);
  await store.put([authorPost], staleAt);
  expect(await store.read([authorPost.id])).toEqual([]);
});

test("inventory-only reads serve sparse relevant rows without starting an upstream refill", async () => {
  const post = inventoryPost(995, "origami");
  await store.put([post], Date.now());
  let providerCalls = 0;
  const inventory = new DiscoveryInventory(
    store,
    new MemoryDiscoveryStore(),
    () => {
      providerCalls += 1;
      return Promise.resolve({ cursor: null, items: [], partial: false });
    }
  );
  const head = await inventory.read(
    "personalized",
    undefined,
    "en",
    ["origami"],
    "all",
    false
  );
  expect(head?.items.map((item) => item.id)).toEqual([post.id]);
  expect(head?.cursor).toBeString();
  const continuation = await inventory.read(
    "personalized",
    head?.cursor ?? undefined,
    "en",
    ["origami"],
    "all",
    false
  );
  expect(continuation?.items).toEqual([]);
  expect(providerCalls).toBe(0);
});

test("a sparse inventory continues through source pages without replaying local posts or crossing persona scopes", async () => {
  const first = inventoryPost(600, "sparse-continuation");
  const second = inventoryPost(601, "sparse-continuation");
  await store.put([first], Date.now());
  const calls: (string | undefined)[] = [];
  const inventory = new DiscoveryInventory(
    store,
    new MemoryDiscoveryStore(),
    (_mode, cursor) => {
      calls.push(cursor);
      return Promise.resolve(
        cursor
          ? { cursor: null, items: [first, second], partial: false }
          : { cursor: "source-page-2", items: [first], partial: false }
      );
    }
  );
  const head = await inventory.read(
    "personalized",
    undefined,
    "en",
    ["sparse-continuation"],
    "all"
  );
  expect(head?.items.map((post) => post.id)).toEqual([first.id]);
  expect(head?.cursor).toBeTruthy();
  expect(calls).toEqual([]);
  expect(
    await inventory.read(
      "personalized",
      head?.cursor ?? undefined,
      "en",
      ["other-persona"],
      "all"
    )
  ).toBeNull();
  expect(calls).toEqual([]);
  const bridge = await inventory.read(
    "personalized",
    head?.cursor ?? undefined,
    "en",
    ["sparse-continuation"],
    "all"
  );
  expect(bridge?.items.map((post) => post.id)).toEqual([second.id]);
  expect(bridge?.cursor).toBeNull();
  expect(calls).toEqual([undefined, "source-page-2"]);
});

test("slow continuation sources preserve local arrivals and their retry position", async () => {
  const first = inventoryPost(700, "outage-continuation");
  const arrival = inventoryPost(701, "outage-continuation");
  const recovered = inventoryPost(702, "outage-continuation");
  const stalled = Promise.withResolvers<{
    cursor: null;
    items: (typeof first)[];
    partial: false;
  }>();
  await store.put([first], Date.now());
  let healthy = false;
  const inventory = new DiscoveryInventory(
    store,
    new MemoryDiscoveryStore(),
    () =>
      healthy
        ? Promise.resolve({
            cursor: null,
            items: [first, arrival, recovered],
            partial: false,
          })
        : stalled.promise,
    false,
    20
  );
  const head = await inventory.read(
    "personalized",
    undefined,
    "en",
    ["outage-continuation"],
    "all"
  );
  await store.put([arrival], Date.now());
  const during = await inventory.read(
    "personalized",
    head?.cursor ?? undefined,
    "en",
    ["outage-continuation"],
    "all"
  );
  expect(during?.items.map((post) => post.id)).toEqual([arrival.id]);
  expect(during?.partial).toBe(true);
  expect(during?.cursor).toBeTruthy();
  healthy = true;
  stalled.reject(new Error("source unavailable"));
  await Bun.sleep(0);
  const after = await inventory.read(
    "personalized",
    during?.cursor ?? undefined,
    "en",
    ["outage-continuation"],
    "all"
  );
  expect(after?.items.map((post) => post.id)).toEqual([recovered.id]);
  expect(after?.partial).toBe(false);
});

test("snapshots older than the policy TTL expire and byte/count limits remain bounded", async () => {
  const expired = inventoryPost(500);
  await store.put([expired], Date.now() - discoveryInventoryRetentionMs - 1000);
  expect(await store.read([expired.id])).toEqual([]);
  for (let offset = 0; offset < 2050; offset += 50) {
    // oxlint-disable-next-line no-await-in-loop -- each bounded insertion batch exercises the atomic cap.
    await store.put(
      Array.from({ length: 50 }, (_, index) =>
        inventoryPost(1000 + offset + index)
      ),
      Date.now()
    );
  }
  expect(await redis.zcard(`${scope}:time`)).toBe(2000);
  expect(Number(await redis.get(`${scope}:bytes`))).toBeLessThanOrEqual(
    24 * 1024 * 1024
  );
});

test("a safe inventory rechecks unlabeled media cues and a separate opt-in inventory can serve adult media", async () => {
  const topic = "optin-safety-regression";
  const safePost = inventoryPost(700, topic, 20);
  const adultPost = {
    ...inventoryPost(702, topic, 20),
    media: [
      {
        alt: "NSFW artwork",
        type: "video" as const,
        url: "https://video.bsky.app/fixture.m3u8",
      },
    ],
  };
  const quietPost = inventoryPost(704, topic, 0);
  await store.put([safePost, adultPost, quietPost], Date.now());
  const continuations = new MemoryDiscoveryStore();
  const safe = new DiscoveryInventory(store, continuations);
  const opted = new DiscoveryInventory(store, continuations, undefined, true);
  const standard = await safe.read("latest", undefined, "en", [topic], "all");
  expect(standard?.items.some((post) => post.id === adultPost.id)).toBe(false);
  expect(standard?.items.some((post) => post.id === quietPost.id)).toBe(true);
  const guest = await safe.read("latest", undefined, "en", [], "all");
  expect(guest?.items.some((post) => post.id === quietPost.id)).toBe(false);
  const enabled = await opted.read("latest", undefined, "en", [topic], "all");
  expect(enabled?.items.some((post) => post.id === adultPost.id)).toBe(true);
});

test("overlapping full reads share validation but never cross a write or invalidation", async () => {
  const post = inventoryPost(983, "concurrency");
  const before = store.read();
  const put = store.put([post], Date.now());
  const after = store.read();
  const duplicate = store.read();
  const remove = store.invalidate(post.id);
  const current = store.read();
  const [old, added, shared, removed] = await Promise.all([
    before,
    after,
    duplicate,
    current,
    put,
    remove,
  ]);
  expect(old.some((item) => item.id === post.id)).toBe(false);
  const entry = added.find((item) => item.id === post.id);
  expect(entry).toEqual(post);
  expect(shared.find((item) => item.id === post.id)).toBe(entry);
  expect(removed.some((item) => item.id === post.id)).toBe(false);
  expect(await store.read([])).toEqual([]);
});

test.each(["post", "author"])(
  "a joining reader observes a remote %s deletion after Redis evaluated the first read",
  async (target) => {
    const post = inventoryPost(target === "post" ? 994 : 995, "remote");
    await store.put([post], Date.now());
    const captured = Promise.withResolvers<undefined>();
    const resume = Promise.withResolvers<undefined>();
    let first = true;
    const delayed = new Proxy(redis, {
      get(client, key) {
        if (key !== "eval") {
          return Reflect.get(client, key);
        }
        return async (...args: [string, number, ...string[]]) => {
          const result = await client.eval(...args);
          if (first) {
            first = false;
            captured.resolve();
            await resume.promise;
          }
          return result;
        };
      },
    });
    const replica = new RedisInventoryStore(delayed, scope);
    const original = replica.read();
    await captured.promise;
    await store.invalidate(target === "post" ? post.id : post.author.id);
    const joining = replica.read();
    resume.resolve();
    const [before, after] = await Promise.all([original, joining]);
    expect(before.some((item) => item.id === post.id)).toBe(true);
    expect(after.some((item) => item.id === post.id)).toBe(false);
  }
);

test("independent reads reuse unchanged validated rows and recover after a journal gap", async () => {
  const writer = new RedisInventoryStore(redis, scope);
  const post = inventoryPost(7001, "incremental");
  const other = inventoryPost(7002, "incremental");
  const now = Date.now();
  await writer.put([post, other], now);
  const first = await store.read();
  const original = first.find((item) => item.id === post.id);
  expect(original).toEqual(post);
  await writer.put([{ ...other, revision: "new-cid" }], now);
  const updated = await store.read();
  expect(updated.find((item) => item.id === post.id)).toBe(original);
  expect(updated.find((item) => item.id === other.id)?.revision).toBe(
    "new-cid"
  );
  await writer.invalidate(post.author.id);
  const afterAuthor = await store.read();
  expect(afterAuthor.some((item) => item.id === post.id)).toBe(false);
  await writer.invalidate(other.id);
  await redis.del(`${scope}:changes`);
  const afterGap = await store.read();
  expect(afterGap.some((item) => item.id === other.id)).toBe(false);
});
