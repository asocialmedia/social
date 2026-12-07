import { afterAll, afterEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  prisma,
  redis,
  upsertExternalPostSnapshot,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";

// Service-backed coverage for public Bluesky discovery.
// Unit keeps the snapshot-validation matrix against a stubbed query. This file
// proves the same filter against stored ExternalPosts rows with real reads.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run bluesky discovery integration tests with bun run test --integration."
  );
}

mock.module("next/cache", () => ({ cacheLife: () => {} }));
const { getPublicBlueskyDiscovery } = await import("./bluesky-discovery");

const tables = prisma.orm.public;
const runId = crypto.randomUUID().slice(0, 8);
let userId = "";
const externalIds: string[] = [];

function post(id: string, overrides: Partial<ExternalPost> = {}): ExternalPost {
  return {
    author: {
      displayName: "Public author",
      handle: "example.bsky.social",
      id: "did:plc:example",
      labels: [],
      source: "bluesky",
      upstreamCounts: {},
      url: "https://bsky.app/profile/did:plc:example",
    },
    createdAt: "2026-11-07T10:00:00.000Z",
    id,
    indexedAt: "2026-11-07T10:00:00.000Z",
    labels: [],
    languages: ["en"],
    media: [],
    revision: "cid",
    segments: [{ text: "A public conversation." }],
    source: "bluesky",
    text: "A public conversation.",
    upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
    url: `https://bsky.app/profile/did:plc:example/post/${id.slice(-4)}`,
    ...overrides,
  };
}

afterEach(async () => {
  for (const id of externalIds.splice(0)) {
    // oxlint-disable-next-line no-await-in-loop -- cleanup is sequential by design
    await tables.ExternalPosts.where({ id })
      .delete()
      .catch(() => null);
  }
  if (userId) {
    await tables.Users.where({ id: userId })
      .delete()
      .catch(() => null);
    userId = "";
  }
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("keeps readable retained snapshots and drops restricted ones", async () => {
  userId = `discovery-${runId}-${crypto.randomUUID().slice(0, 4)}`;
  await tables.Users.create({
    displayName: userId,
    email: `${userId}@example.test`,
    id: userId,
    username: userId,
  });
  const goodUri = `at://did:plc:example/app.bsky.feed.post/good${runId}`;
  const badUri = `at://did:plc:example/app.bsky.feed.post/bad${runId}`;
  const good = post(goodUri);
  const bad = post(badUri, { labels: ["!no-unauthenticated"] });
  for (const snapshot of [good, bad]) {
    // oxlint-disable-next-line no-await-in-loop -- seeding is sequential by design
    const id = await upsertExternalPostSnapshot(snapshot);
    externalIds.push(id);
    // oxlint-disable-next-line no-await-in-loop -- seeding is sequential by design
    await tables.ExternalEngagements.create({
      amplified: true,
      externalPostId: id,
      userId,
    });
  }
  const result = await getPublicBlueskyDiscovery();
  const ids = result.map((item) => item.id);
  expect(ids).toContain(goodUri);
  expect(ids).not.toContain(badUri);
});
