import { afterAll, expect, test } from "bun:test";

import Redis from "ioredis";

import { inventoryPost } from "./discovery-fixtures";
import { RedisInventoryStore } from "./discovery-inventory";
import {
  createDiscoveryRotation,
  rotationCandidates,
} from "./discovery-rotation";

const url = process.env.REDIS_URL;
if (process.env.ASM_TEST_CONTAINERS !== "1" || !url) {
  throw new Error("Use the isolated integration database");
}
const redis = new Redis(url, { maxRetriesPerRequest: 1 });
const prefix = `test:{rotation-${crypto.randomUUID()}}`;
afterAll(async () => {
  const keys = await redis.keys(`${prefix}:*`);
  if (keys.length) {
    await redis.del(...keys);
  }
  await redis.quit();
});

const minute = 60_000;
const term = crypto.randomUUID().replaceAll("-", "");

function createScenario() {
  const scope = `${prefix}:${crypto.randomUUID()}`;
  const store = new RedisInventoryStore(redis, scope);
  const batches: string[][] = [];
  const lease = `${scope}:rotation:lease`;
  const options = {
    redis,
    scope,
    read: () => store.read(),
    watched: () => [term],
    busy: () => Promise.resolve(false),
    enqueue: (ids: string[]) => {
      batches.push(ids);
      return Promise.resolve(true);
    },
  };
  const restart = async () => {
    await redis.del(lease);
    return createDiscoveryRotation(options)();
  };
  return { store, batches, lease, options, restart };
}

test("rechecks can outlive a body after restart, never serve it or retry a missing verification", async () => {
  const { store, batches, options, restart } = createScenario();
  const post = inventoryPost(2, term);
  const time = Date.now();
  await store.put([post], time - 6 * minute);
  expect(await createDiscoveryRotation(options)()).toMatchObject({ queued: 0 });
  // Simulate eviction of the original body and restart after its normal deadline.
  await redis.del(
    `${options.scope}:posts`,
    `${options.scope}:time`,
    `${options.scope}:generation`
  );
  options.read = () => new RedisInventoryStore(redis, options.scope).read();
  expect(await options.read()).toEqual([]);
  await redis.del(`${options.scope}:rotation:lease`);
  expect(
    await createDiscoveryRotation({
      ...options,
      now: () => time + 5 * minute,
    })()
  ).toMatchObject({ queued: 1 });
  expect(batches).toEqual([[post.id]]);
  expect(await options.read()).toEqual([]);
  expect(await restart()).toMatchObject({ queued: 0 });
});

test("withdrawn posts and authors cancel retained identifiers across replicas", async () => {
  const { store, batches, options, lease } = createScenario();
  const a = inventoryPost(3, term);
  const b = inventoryPost(4, term);
  const time = Date.now();
  await store.put([a, b], time - 6 * minute);
  await createDiscoveryRotation(options)();
  await store.invalidate(a.id);
  await store.invalidate(b.author.id);
  await redis.del(lease);
  expect(
    await createDiscoveryRotation({
      ...options,
      now: () => time + 2 * minute,
    })()
  ).toMatchObject({ queued: 0 });
  expect(batches).toEqual([]);
});

test("queue pressure defers work and a failed enqueue remains retryable once", async () => {
  const { store, batches, options, restart } = createScenario();
  const post = inventoryPost(3, term);
  await store.put([post], Date.now() - 8 * minute);
  options.busy = () => Promise.resolve(true);
  expect(await restart()).toMatchObject({ deferred: true });
  options.busy = () => Promise.resolve(false);
  const { enqueue } = options;
  options.enqueue = () => Promise.resolve(false);
  expect(await restart()).toMatchObject({ reserved: 1, queued: 0 });
  options.enqueue = enqueue;
  expect(await restart()).toMatchObject({ queued: 1 });
  expect(await restart()).toMatchObject({ queued: 0 });
  expect(batches).toEqual([[post.id]]);
});

test("replicas coalesce work, avoid rechecking fresh rows and bound bursts", async () => {
  const { store, batches, options, restart } = createScenario();
  const posts = Array.from({ length: 26 }, (_, i) => inventoryPost(i, term));
  await store.put(posts, Date.now() - 8 * minute);
  await Promise.all([
    createDiscoveryRotation(options)(),
    createDiscoveryRotation(options)(),
  ]);
  expect(batches.map((ids) => ids.length)).toEqual([16]);
  await store.put(posts, Date.now());
  expect(await restart()).toMatchObject({ queued: 0 });
});

test("fresh clips and underserved subjects survive competition from popular authors", () => {
  const now = Date.now();
  const other = crypto.randomUUID().replaceAll("-", "");
  const rare = inventoryPost(1024, other, 0);
  const popular = Array.from({ length: 500 }, (_, i) =>
    inventoryPost(i, term, 200)
  );
  const expired = {
    ...inventoryPost(999, term),
    createdAt: new Date(now - 14 * 60 * minute).toISOString(),
  };
  const unrelated = inventoryPost(1234, "unrelated");
  const hidden = { ...inventoryPost(1111, term), labels: ["!hide"] };
  const selected = rotationCandidates(
    [...popular, rare, expired, unrelated, hidden],
    [term, other],
    now
  );
  expect(selected).toHaveLength(400);
  expect(selected.slice(0, 4).some((x) => x.id === rare.id)).toBe(true);
  expect(rotationCandidates([expired, unrelated, hidden], [term], now)).toEqual(
    []
  );
  expect(rotationCandidates(popular, [], now)).toEqual([]);
  expect(
    rotationCandidates(
      popular.map((row) => ({ ...row, author: rare.author })),
      [term],
      now
    )
  ).toHaveLength(2);
});
