import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  upsertExternalPostSnapshot,
  postViewsCache,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";

import { post as fixture } from "@/lib/protocols/following-feed-fixtures";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Liked post tests");
const tables = prisma.orm.public;
const at = (ms: number) => toPrismaDateTime(new Date(ms));
let viewer: string | null;
let reader: string;
let author: string;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
mock.module("server-only", () => ({}));
const { GET } = await import("./route");
const readAmplified = () =>
  GET(new Request("http://localhost/api/posts/liked"));

beforeEach(async () => {
  [reader, author] = await Promise.all([users.create(), users.create()]);
  viewer = reader;
});
afterEach(users.clean);
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("requires authentication", async () => {
  viewer = null;
  const response = await readAmplified();
  expect(response.status).toBe(401);
});

test("returns an empty page when the viewer has no amplifications", async () => {
  const response = await readAmplified();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ nextCursor: null, posts: [] });
});

test("orders the viewer's amplifications by vote recency and hydrates Redis view deltas", async () => {
  const [first, latest, muted, otherViewer] = await tables.Posts.createAll(
    ["First", "Latest", "Muted", "Other viewer"].map((content) => ({
      content,
      userId: author,
      viewCount: 5,
    }))
  );
  await tables.Votes.createAll([
    {
      createdAt: toPrismaDateTime(new Date(1)),
      postId: first.id,
      userId: reader,
      value: 1,
    },
    {
      createdAt: toPrismaDateTime(new Date(2)),
      postId: latest.id,
      userId: reader,
      value: 1,
    },
    { postId: muted.id, userId: reader, value: -1 },
    { postId: otherViewer.id, userId: author, value: 1 },
  ]);
  await postViewsCache.incrementView(latest.id, { userId: reader });
  const response = await readAmplified();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    nextCursor: null,
    posts: [
      expect.objectContaining({ id: latest.id, viewCount: 6 }),
      expect.objectContaining({ id: first.id, viewCount: 5 }),
    ],
  });
});

test("merges ASM and Bluesky by amplification time regardless of visits or bookmark updates", async () => {
  const did = `did:plc:${crypto.randomUUID().replaceAll("-", "")}`;
  const external = fixture(did, 1);
  const externalId = await upsertExternalPostSnapshot(external);
  const savedOnly = await upsertExternalPostSnapshot(fixture(did, 2));
  try {
    const [older, newer] = await tables.Posts.createAll(
      ["older", "newer"].map((content) => ({ content, userId: author }))
    );
    await tables.Votes.createAll([
      { createdAt: at(1), postId: older.id, userId: reader, value: 1 },
      { createdAt: at(3), postId: newer.id, userId: reader, value: 1 },
    ]);
    await tables.ExternalEngagements.createAll([
      {
        externalPostId: externalId,
        userId: reader,
        amplified: true,
        amplifiedAt: at(2),
        updatedAt: at(9),
        bookmarked: false,
      },
      {
        externalPostId: savedOnly,
        userId: reader,
        amplified: false,
        amplifiedAt: at(4),
        updatedAt: at(10),
        bookmarked: true,
      },
    ]);
    const response = await readAmplified();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      posts: [
        { id: newer.id },
        {
          id: external.id,
          external: { asm: { amplified: true, bookmarked: false } },
        },
        { id: older.id },
      ],
    });
  } finally {
    await tables.ExternalPosts.where((row) =>
      row.id.in([externalId, savedOnly])
    ).deleteAndCount();
  }
});
