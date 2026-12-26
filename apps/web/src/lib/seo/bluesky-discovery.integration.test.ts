import { afterAll, afterEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  prisma,
  redis,
  upsertExternalPostSnapshot,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";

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
  const ids = externalIds.splice(0);
  if (userId) {
    await tables.Users.where({ id: userId }).deleteFirst();
    userId = "";
  }
  if (ids.length > 0) {
    await tables.ExternalPosts.where((row) => row.id.in(ids)).deleteAndCount();
  }
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("keeps readable retained snapshots and rejects restricted or invalid stored rows", async () => {
  userId = `discovery-${runId}-${crypto.randomUUID().slice(0, 4)}`;
  await tables.Users.create({
    displayName: userId,
    email: `${userId}@example.test`,
    id: userId,
    username: userId,
  });
  const makeUri = (tag: string) =>
    `at://did:plc:example/app.bsky.feed.post/${tag}${runId}`;
  const good = post(makeUri("good"));
  const excluded = [
    { ...post(makeUri("restricted")), labels: ["!no-unauthenticated"] },
    {
      ...post(makeUri("author")),
      author: { ...good.author, labels: ["!takedown"] },
    },
    { ...post(makeUri("quote")), quote: { ...good, labels: ["!hide"] } },
    { ...post(makeUri("text")), text: "An adults-only 18+ conversation." },
    { ...post(makeUri("label")), labels: ["porn"] },
  ];
  const malformed = post(makeUri("malformed"));
  const wrongUri = post(makeUri("wrong-uri"));
  await Promise.all(
    [good, ...excluded, malformed, wrongUri].map(async (snapshot) => {
      const id = await upsertExternalPostSnapshot(snapshot);
      externalIds.push(id);
      await tables.ExternalEngagements.create({
        amplified: true,
        externalPostId: id,
        userId,
      });
      if (snapshot === malformed) {
        await tables.ExternalPosts.where({ id }).updateFirst({
          snapshot: { text: "Incomplete source" },
        });
      }
      if (snapshot === wrongUri) {
        await tables.ExternalPosts.where({ id }).updateFirst({
          snapshot: { ...wrongUri, id: makeUri("mismatch") },
        });
      }
    })
  );
  const result = await getPublicBlueskyDiscovery();
  const ids = result.map((item) => item.id);
  expect(result).toContainEqual(good);
  for (const snapshot of [...excluded, malformed, wrongUri]) {
    expect(ids).not.toContain(snapshot.id);
  }
  expect(ids).not.toContain(makeUri("mismatch"));
});
