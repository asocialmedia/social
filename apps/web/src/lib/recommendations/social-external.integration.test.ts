import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  cacheRedis,
  closePrisma,
  prisma,
  redis,
  toPrismaDateTime,
  upsertExternalPostSnapshot,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";

import { post } from "@/lib/protocols/following-feed-fixtures";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers(
  "social external recommendations integration tests"
);
const tables = prisma.orm.public;
const externalIds: string[] = [];
let viewer: string;
const hydrate = mock(
  (_ids: string[], _signal: AbortSignal): Promise<ExternalPost[]> =>
    Promise.resolve([])
);
const background: (() => Promise<void>)[] = [];

mock.module("@/lib/protocols/service", () => ({ readBlueskyPosts: hydrate }));
mock.module("next/server", () => ({
  after: (work: () => Promise<void>) => background.push(work),
}));
const { socialExternalRecommendations } = await import("./social-external");

beforeEach(async () => {
  viewer = await users.create();
  hydrate.mockReset();
  hydrate.mockResolvedValue([]);
  background.length = 0;
});

async function seedAmplifications(count: number): Promise<ExternalPost[]> {
  const followed = await users.create();
  await tables.Follows.create({ followerId: viewer, followingId: followed });
  const did = `did:plc:${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`;
  const now = Date.now();
  const posts = Array.from({ length: count }, (_, index) =>
    post(did, index + 1)
  );
  const ids = await Promise.all(
    posts.map(async (snapshot) => {
      const id = await upsertExternalPostSnapshot(snapshot);
      externalIds.push(id);
      return id;
    })
  );
  await tables.ExternalEngagements.createAll(
    ids.map((externalPostId, index) => ({
      amplified: true,
      externalPostId,
      updatedAt: toPrismaDateTime(new Date(now - (count - index) * 3_600_000)),
      userId: followed,
    }))
  );
  return posts;
}

afterEach(async () => {
  await users.clean();
  const ids = externalIds.splice(0);
  if (ids.length > 0) {
    await tables.ExternalPosts.where((row) => row.id.in(ids)).deleteAndCount();
  }
});

afterAll(async () => {
  await closePrisma();
  cacheRedis.disconnect();
  redis.disconnect();
});

function recommend(
  includeCandidates: boolean,
  revision = "1",
  includeExplicit = false
) {
  return socialExternalRecommendations(
    viewer,
    includeCandidates,
    new AbortController().signal,
    "test",
    { revision, includeExplicit }
  );
}

test("an empty social graph returns no candidates without hydrating", async () => {
  const result = await recommend(true);
  expect(result.items).toEqual([]);
  expect(result.partial).toBe(false);
  expect(hydrate).not.toHaveBeenCalled();
});

test("followed amplifications hydrate the strongest candidates inside the protocol batch limit", async () => {
  const snapshots = await seedAmplifications(30);
  const result = await recommend(true);
  expect(result).toMatchObject({ items: [], partial: true });
  expect(hydrate).not.toHaveBeenCalled();
  await background.shift()?.();
  expect(hydrate).toHaveBeenCalledTimes(1);
  expect(hydrate).toHaveBeenCalledWith(
    snapshots
      .slice(5)
      .toReversed()
      .map(({ id }) => id),
    expect.any(AbortSignal),
    "test",
    true,
    false,
    false,
    undefined
  );
  expect(background).toHaveLength(0);

  hydrate.mockClear();
  const continuation = await recommend(false);
  expect(hydrate).not.toHaveBeenCalled();
  expect(continuation.weights.size).toBe(25);
  for (const snapshot of snapshots.slice(5)) {
    expect(continuation.weights.get(snapshot.id)).toBeGreaterThan(0);
  }
});

test("a cold graph never waits on remote posts, even when the provider stalls", async () => {
  const [snapshot] = await seedAmplifications(1);
  const stalled = Promise.withResolvers<ExternalPost[]>();
  hydrate.mockReturnValueOnce(stalled.promise);
  const cold = await recommend(true);
  expect(cold).toMatchObject({ items: [], partial: true });
  expect(hydrate).not.toHaveBeenCalled();
  const warming = background.shift()?.();
  const concurrent = await recommend(true);
  expect(concurrent.partial).toBe(true);
  stalled.resolve([snapshot, post(snapshot.author.id, 400)]);
  await Promise.all([warming, background.shift()?.()]);
  expect(hydrate).toHaveBeenCalledTimes(1);
  expect(await recommend(true)).toMatchObject({
    items: [{ id: snapshot.id }],
    partial: false,
  });
  expect(background).toHaveLength(0);
});

test("a successful empty response is cached but errors leave the graph partial", async () => {
  await seedAmplifications(1);
  hydrate.mockRejectedValueOnce(new Error("temporary outage"));
  await recommend(true);
  await background.shift()?.();
  expect(await recommend(true)).toMatchObject({ items: [], partial: true });
  await background.shift()?.();
  expect(hydrate).toHaveBeenCalledTimes(1);
  await recommend(true, "changed");
  await background.shift()?.();
  expect(await recommend(true, "changed")).toMatchObject({
    items: [],
    partial: false,
  });
});

test("current policy, active relationships and invalidations fence cached recommendations", async () => {
  const [snapshot] = await seedAmplifications(1);
  hydrate.mockResolvedValue([snapshot]);
  await recommend(true);
  await background.shift()?.();
  const warm = await recommend(true);
  expect(warm.items).toHaveLength(1);
  expect(await recommend(true, "new-policy")).toMatchObject({ items: [] });
  expect(await recommend(true, "1", true)).toMatchObject({ items: [] });
  const fence = "asm:protocols:{inventory:v2}:invalidated";
  try {
    await redis.hset(fence, snapshot.author.id, Date.now());
    expect(await recommend(true)).toMatchObject({ items: [] });
  } finally {
    await redis.hdel(fence, snapshot.author.id);
  }
  await tables.Follows.where({ followerId: viewer }).deleteAndCount();
  expect(await recommend(true)).toMatchObject({ items: [], partial: false });
});

test("a cold head may use only the current approved inventory revision", async () => {
  const [snapshot] = await seedAmplifications(1);
  const prefix = "asm:protocols:{inventory:v2}";
  try {
    await redis.hset(`${prefix}:posts`, snapshot.id, JSON.stringify(snapshot));
    await redis.zadd(`${prefix}:time`, Date.now(), snapshot.id);
    expect(await recommend(true)).toMatchObject({
      items: [{ id: snapshot.id }],
      partial: true,
    });
    await redis.hset(`${prefix}:invalidated`, snapshot.id, Date.now());
    expect(await recommend(true)).toMatchObject({ items: [] });
    expect(hydrate).not.toHaveBeenCalled();
  } finally {
    await redis.zrem(`${prefix}:time`, snapshot.id);
    await redis.hdel(`${prefix}:posts`, snapshot.id);
    await redis.hdel(`${prefix}:invalidated`, snapshot.id);
  }
});
