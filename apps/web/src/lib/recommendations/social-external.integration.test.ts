import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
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
  redis.disconnect();
});

function recommend(includeCandidates: boolean) {
  return socialExternalRecommendations(
    viewer,
    includeCandidates,
    new AbortController().signal,
    "test"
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
  await recommend(true);
  expect(hydrate).toHaveBeenCalledTimes(1);
  expect(hydrate).toHaveBeenCalledWith(
    snapshots
      .slice(5)
      .toReversed()
      .map(({ id }) => id),
    expect.any(AbortSignal),
    "test",
    true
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

test("optional graph failures warm in the background instead of failing healthy discovery", async () => {
  await seedAmplifications(1);
  hydrate.mockRejectedValueOnce(new Error("temporary outage"));
  const result = await recommend(true);
  expect(result).toMatchObject({ items: [], partial: true });
  expect(background).toHaveLength(1);
  await background[0]?.();
  expect(hydrate).toHaveBeenCalledTimes(2);
});

test("optional hydration cannot hold discovery past its deadline when the provider ignores cancellation", async () => {
  await seedAmplifications(1);
  const stalled = Promise.withResolvers<ExternalPost[]>();
  hydrate.mockReturnValueOnce(stalled.promise);
  try {
    const result = await Promise.race([recommend(true), Bun.sleep(2000)]);
    expect(result).toMatchObject({ items: [], partial: true });
    expect(background).toHaveLength(1);
  } finally {
    stalled.resolve([]);
  }
});
