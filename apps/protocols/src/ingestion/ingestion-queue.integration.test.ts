// Queue recovery is asynchronous; deadlines bound each wait without stopping the workers' event loop.
// oxlint-disable no-await-in-loop
import { expect, test } from "bun:test";

import { BlueskyClient } from "@asm/protocols/bluesky";
import { ProtocolError } from "@asm/protocols/contracts";
import {
  FEED_EVENTS_CHANNEL,
  INVENTORY_EVENTS_CHANNEL,
} from "@asm/protocols/discovery";
import Redis from "ioredis";

import { inventoryPost } from "../discovery/discovery-fixtures";
import { hydrateDiscoveryBatch } from "../discovery/discovery-ingestion";
import { RedisInventoryStore } from "../discovery/discovery-inventory-store";
import { createDiscoveryLive } from "../discovery/discovery-live";
import { MemoryDiscoveryStore } from "../discovery/discovery-store";
import { createIngestionQueue } from "./ingestion-queue";

const redisUrl = process.env.PROTOCOLS_TEST_REDIS_URL;
if (process.env.ASM_TEST_CONTAINERS !== "1" || !redisUrl) {
  throw new Error("Run Redis tests with bun run test --integration.");
}
const id = "at://did:plc:alice/app.bsky.feed.post/example";
const logger = { debug() {}, error() {}, info() {}, warn() {} };
async function until(condition: () => boolean, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error("Queue test deadline exceeded");
    }
    await Bun.sleep(25);
  }
}

test.each([404, 503])(
  "author endpoint %i recovers before job attempts are exhausted and keeps its source fence",
  async (status) => {
    const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
    const scope = `protocol-hydration-real-cooldown-${crypto.randomUUID()}`;
    let reads = 0;
    const client = new BlueskyClient({
      fetch: (input) => {
        if (
          new URL(String(input)).pathname.endsWith("/app.bsky.actor.getProfile")
        ) {
          return Promise.resolve(
            Response.json({ did: "did:plc:alice", handle: "alice.bsky.social" })
          );
        }
        reads += 1;
        return Promise.resolve(
          reads === 1
            ? Response.json({ error: "Unavailable" }, { status })
            : Response.json({ error: "RecordNotFound" }, { status: 400 })
        );
      },
      maxRetries: 0,
    });
    const sourceFence = Date.now() - 65_000;
    let storedFence = 0;
    const queue = createIngestionQueue({
      coordinator: true,
      hydrate: async (_ids, startedAt) => {
        if (!(await client.allowsRecommendations("did:plc:alice"))) {
          throw new Error("Unexpected denial");
        }
        storedFence = startedAt;
        return 1;
      },
      logger,
      node: "local",
      redis,
      redisUrl,
      scope,
    });
    try {
      await queue.worker.waitUntilReady();
      await queue.refresh();
      await queue.queue.add("hydrate", {
        ids: [id],
        scheduledAt: sourceFence,
        startedAt: sourceFence,
      });
      await until(() => queue.status().completed === 1, 12_000);
      expect(reads).toBe(2);
      expect(storedFence).toBe(sourceFence);
      const [job] = await queue.queue.getCompleted(0, 0);
      expect(job?.data.startedAt).toBe(sourceFence);
      expect(job?.data.scheduledAt).toBeGreaterThan(sourceFence);
      expect(job?.attemptsMade).toBe(1);
      expect(queue.status().failed).toBe(0);
    } finally {
      client.close();
      await queue.worker.close(true);
      await queue.queue.obliterate({ force: true });
      await queue.close();
      await redis.del(`${scope}:workers`);
      redis.disconnect();
    }
  },
  15_000
);

test("temporary reader failures without Retry-After recover without exhausting job attempts", async () => {
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  const scope = `protocol-hydration-cooldown-${crypto.randomUUID()}`;
  let reads = 0;
  const queue = createIngestionQueue({
    coordinator: true,
    hydrate: () => {
      reads += 1;
      return reads === 1
        ? Promise.reject(new ProtocolError("unavailable", "Reader recovering"))
        : Promise.resolve(4);
    },
    logger,
    node: "local",
    redis,
    redisUrl,
    scope,
  });
  try {
    await queue.worker.waitUntilReady();
    await queue.refresh();
    expect(await queue.enqueue([id], Date.now())).toBe(true);
    await until(() => queue.status().completed === 1, 24_000);
    expect(reads).toBe(2);
    expect(queue.status().failed).toBe(0);
    const [job] = await queue.queue.getCompleted(0, 0);
    expect(job?.returnvalue).toBe(4);
    expect(job?.attemptsMade).toBe(1);
  } finally {
    await queue.worker.close(true);
    await queue.queue.obliterate({ force: true });
    await queue.close();
    await redis.del(`${scope}:workers`);
    redis.disconnect();
  }
}, 30_000);

test("shared ingestion batches run remotely and node removal returns work to the local consumer", async () => {
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  const scope = `protocol-hydration-test-${crypto.randomUUID()}`;
  await redis.ping();
  const nodes = ["remote"];
  const primary = createIngestionQueue({
    allowedNodes: nodes,
    coordinator: true,
    hydrate: () => Promise.resolve(1),
    logger,
    node: "local",
    redis,
    redisUrl,
    scope,
  });
  const remote = createIngestionQueue({
    coordinator: false,
    hydrate: () => Promise.resolve(1),
    logger,
    node: "remote",
    redis,
    redisUrl,
    scope,
  });
  try {
    await primary.worker.waitUntilReady();
    await primary.refresh();
    await remote.refresh();
    expect(primary.status().permitted).toBe(false);
    expect(remote.status().permitted).toBe(true);
    expect(await primary.enqueue([id], Date.now())).toBe(true);
    await until(() => remote.status().completed === 1);
    nodes.splice(0);
    await primary.refresh();
    await remote.refresh();
    expect(primary.status().permitted).toBe(true);
    expect(remote.status().permitted).toBe(false);
    expect(await primary.enqueue([id], Date.now())).toBe(true);
    await until(() => primary.status().completed === 1);
    expect(remote.status().completed).toBe(1);
    nodes.push("remote");
    await primary.refresh();
    await remote.refresh();
    expect(primary.status().permitted).toBe(false);
    expect(remote.status().permitted).toBe(true);
    expect(await primary.enqueue([id], Date.now())).toBe(true);
    await until(() => remote.status().completed === 2);
    await redis.del(`${scope}:workers`);
    await remote.refresh();
    expect(remote.status().permitted).toBe(false);
  } finally {
    await remote.worker.close(true);
    await primary.worker.close(true);
    await primary.queue.obliterate({ force: true });
    await remote.close();
    await primary.close();
    await redis.del(`${scope}:workers`);
    redis.disconnect();
  }
}, 15_000);

test("remote hydration writes shared policy-checked inventory and cannot undo a newer deletion", async () => {
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  await redis.ping();
  const scope = `protocol-hydration-inventory-${crypto.randomUUID()}`;
  const inventoryScope = `${scope}:inventory`;
  const store = new RedisInventoryStore(redis, inventoryScope);
  let published = 0;
  const remote = createIngestionQueue({
    coordinator: false,
    hydrate: (ids, startedAt) =>
      hydrateDiscoveryBatch(
        {
          client: {
            allowsRecommendations: (did) => Promise.resolve(!did.endsWith("1")),
            getPosts: () =>
              Promise.resolve([inventoryPost(0), inventoryPost(1)]),
          },
          publish: () => {
            published += 1;
            return Promise.resolve();
          },
          store,
        },
        ids,
        startedAt
      ),
    logger,
    node: "remote",
    redis,
    redisUrl,
    scope,
  });
  try {
    await remote.refresh();
    expect(remote.status().permitted).toBe(false);
    await redis.set(`${scope}:workers`, JSON.stringify(["remote"]), "EX", 30);
    await remote.refresh();
    expect(await remote.enqueue([inventoryPost(0).id], Date.now())).toBe(true);
    await until(() => remote.status().completed === 1);
    const reader = new RedisInventoryStore(redis, inventoryScope);
    const posts = await reader.read();
    expect(posts.map((post) => post.id)).toEqual([inventoryPost(0).id]);
    expect(published).toBe(1);
    const startedAt = Date.now();
    await store.invalidate(inventoryPost(0).id);
    await remote.enqueue([inventoryPost(0).id], startedAt);
    await until(() => remote.status().completed === 2);
    expect(await reader.read()).toEqual([]);
    await redis.set(`${scope}:workers`, "invalid");
    await remote.refresh();
    expect(remote.status().permitted).toBe(false);
  } finally {
    await remote.worker.close(true);
    await remote.queue.obliterate({ force: true });
    await remote.close();
    const keys = await redis.keys(`${scope}:*`);
    if (keys.length) {
      await redis.del(...keys);
    }
    redis.disconnect();
  }
}, 15_000);

test("a disappeared remote consumer has its unfinished batch reclaimed locally", async () => {
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  await redis.ping();
  const scope = `protocol-hydration-recovery-${crypto.randomUUID()}`;
  const claimed = Promise.withResolvers<undefined>();
  const blocked = Promise.withResolvers<number>();
  const nodes = ["remote"];
  const primary = createIngestionQueue({
    allowedNodes: nodes,
    coordinator: true,
    hydrate: () => Promise.resolve(1),
    lockDuration: 1000,
    logger,
    node: "local",
    redis,
    redisUrl,
    scope,
    stalledInterval: 250,
  });
  const remote = createIngestionQueue({
    coordinator: false,
    hydrate: () => {
      claimed.resolve();
      return blocked.promise;
    },
    lockDuration: 1000,
    logger,
    node: "remote",
    redis,
    redisUrl,
    scope,
    stalledInterval: 250,
  });
  try {
    await primary.worker.waitUntilReady();
    await primary.refresh();
    await remote.refresh();
    expect(remote.status().permitted).toBe(true);
    expect(await primary.enqueue([id], Date.now())).toBe(true);
    await Promise.race([
      claimed.promise,
      Bun.sleep(5000).then(() => {
        throw new Error("Remote did not claim work");
      }),
    ]);
    await redis.del(`${scope}:workers`);
    const draining = remote.refresh();
    await Bun.sleep(25);
    await remote.close();
    nodes.splice(0);
    await primary.refresh();
    await until(() => primary.status().completed === 1);
    expect(primary.status().completed).toBe(1);
    blocked.resolve(0);
    await draining;
  } finally {
    blocked.resolve(0);
    await remote.worker.close(true);
    await primary.worker.close(true);
    await primary.queue.obliterate({ force: true });
    await remote.close();
    await primary.close();
    await redis.del(`${scope}:workers`);
    redis.disconnect();
  }
}, 15_000);

test("hydration wakes the coordinator through Redis and emits a scoped feed hint", async () => {
  const redis = new Redis(redisUrl);
  const subscriber = redis.duplicate();
  const scope = `arrival-${crypto.randomUUID()}`;
  const store = new RedisInventoryStore(redis, scope);
  const post = inventoryPost(1);
  const hints: string[] = [];
  const live = createDiscoveryLive({
    inventory: store,
    store: new MemoryDiscoveryStore(),
    publish: (channel, message) => redis.publish(scope + channel, message),
    read: () => Promise.reject(new Error("Unexpected remote request")),
  });
  try {
    live.watch({ mode: "trending", locale: "en", topics: ["TypeScript"] });
    subscriber.on("message", (channel, message) => {
      if (channel === scope + INVENTORY_EVENTS_CHANNEL) {
        live.inventoryChanged(JSON.parse(message));
      } else {
        hints.push(message);
      }
    });
    await subscriber.subscribe(
      scope + INVENTORY_EVENTS_CHANNEL,
      scope + FEED_EVENTS_CHANNEL
    );
    await hydrateDiscoveryBatch(
      {
        client: {
          allowsRecommendations: () => Promise.resolve(true),
          getPosts: () => Promise.resolve([post]),
        },
        store,
        publish: (ids) =>
          redis.publish(scope + INVENTORY_EVENTS_CHANNEL, JSON.stringify(ids)),
      },
      [post.id],
      Date.now()
    );
    await until(() => hints.length > 0);
    expect(hints.map((message) => JSON.parse(message))).toEqual([
      { source: "bluesky", locale: "en", mode: "trending" },
    ]);
  } finally {
    live.stop();
    subscriber.disconnect();
    const keys = await redis.keys(`${scope}:*`);
    if (keys.length) {
      await redis.del(...keys);
    }
    redis.disconnect();
  }
}, 10_000);

test("batch identity ignores repeats and input order but preserves newer source fences", async () => {
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  const scope = `dedup-${crypto.randomUUID()}`;
  const queue = createIngestionQueue({
    coordinator: true,
    allowedNodes: ["remote"],
    hydrate: () => Promise.resolve(0),
    logger,
    node: "local",
    redis,
    redisUrl,
    scope,
  });
  try {
    await queue.queue.waitUntilReady();
    await queue.refresh();
    const start = Date.now();
    await Promise.all([
      queue.enqueue([id, id, `${id}2`], start),
      queue.enqueue([`${id}2`, id], start),
      queue.enqueue([id, `${id}2`], start + 1),
    ]);
    const jobs = await queue.queue.getWaiting();
    expect(jobs).toHaveLength(2);
    expect(jobs.every((job) => job.data.ids.length === 2)).toBe(true);
  } finally {
    await queue.queue.obliterate({ force: true });
    await queue.close();
    await redis.del(`${scope}:workers`);
    redis.disconnect();
  }
});
