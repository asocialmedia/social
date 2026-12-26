import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  and,
  BOOKMARK_GIVEN_AURA,
  closePrisma,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Post bookmark tests");
const tables = prisma.orm.public;
let viewer: string | null;
let author: string;
let bookmarker: string;
let postId: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { DELETE, GET, POST } = await import("./route");

const bookmark = (userId = bookmarker) =>
  tables.Bookmarks.where((row) =>
    and(row.postId.eq(postId), row.userId.eq(userId))
  ).first();
const balances = () =>
  Promise.all(
    [bookmarker, author].map(async (id) => {
      const row = await tables.Users.first({ id });
      return row?.aura;
    })
  );
const ledger = () =>
  tables.AuraLogs.where((row) => row.postId.eq(postId))
    .select("amount", "issuerId", "postId", "targetUserId", "_type", "userId")
    .all();

beforeEach(async () => {
  [author, bookmarker] = await Promise.all([users.create(), users.create()]);
  viewer = bookmarker;
  const post = await tables.Posts.create({
    content: "Bookmark fixture",
    userId: author,
  });
  postId = post.id;
});

afterEach(async () => {
  await tables.AuraLogs.where((row) => row.postId.eq(postId)).deleteAndCount();
  await users.clean();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function call(
  handler: typeof GET | typeof POST | typeof DELETE,
  method: string,
  id = postId
) {
  return handler(
    new Request(`http://localhost/api/posts/${id}/bookmark`, { method }),
    {
      params: Promise.resolve({ postId: id }),
    }
  );
}

function expectLedgerEntries(
  entries: Awaited<ReturnType<typeof ledger>>,
  bookmarkerAmount: number,
  authorAmount: number
) {
  expect(entries).toEqual(
    expect.arrayContaining([
      {
        _type: "POST_BOOKMARKED",
        amount: bookmarkerAmount,
        issuerId: bookmarker,
        postId,
        targetUserId: bookmarker,
        userId: bookmarker,
      },
      {
        _type: "POST_BOOKMARK_RECEIVED",
        amount: authorAmount,
        issuerId: bookmarker,
        postId,
        targetUserId: author,
        userId: author,
      },
    ])
  );
}

test("rejects unauthenticated mutations and missing posts", async () => {
  const before = await balances();
  viewer = null;
  const unauthorized = await call(POST, "POST");
  expect(unauthorized.status).toBe(401);
  viewer = bookmarker;
  const missing = await call(POST, "POST", crypto.randomUUID());
  expect(missing.status).toBe(404);
  expect(await bookmark()).toBeNull();
  expect(await balances()).toEqual(before);
});

test("stores a flat curation credit and a weighted author credit exactly once", async () => {
  await tables.Users.where({ id: bookmarker }).updateFirst({
    aura: 500,
    createdAt: toPrismaDateTime(new Date("2020-01-01T00:00:00.000Z")),
  });
  const before = await balances();
  const added = await call(POST, "POST");
  expect(added.status).toBe(200);
  const row = await bookmark();
  if (!row) {
    throw new Error("The bookmark was not persisted.");
  }
  expect(row.bookmarkerAura).toBe(BOOKMARK_GIVEN_AURA);
  expect(row.authorAura).toBeGreaterThan(0);
  expect(await balances()).toEqual([
    Number(before[0]) + row.bookmarkerAura,
    Number(before[1]) + row.authorAura,
  ]);
  const entries = await ledger();
  expect(entries).toHaveLength(2);
  expectLedgerEntries(entries, row.bookmarkerAura, row.authorAura);

  const repeated = await call(POST, "POST");
  expect(repeated.status).toBe(200);
  expect(await bookmark()).toEqual(row);
  expect(await ledger()).toHaveLength(2);
});

test("self-bookmarks award no aura and GET is scoped to the viewer", async () => {
  const before = await balances();
  viewer = author;
  const added = await call(POST, "POST");
  expect(added.status).toBe(200);
  expect(await bookmark(author)).toMatchObject({
    authorAura: 0,
    bookmarkerAura: 0,
  });
  expect(await balances()).toEqual(before);
  expect(await ledger()).toEqual([]);
  const own = await call(GET, "GET");
  expect(await own.json()).toEqual({ isBookmarkedByUser: true });
  viewer = bookmarker;
  const other = await call(GET, "GET");
  expect(await other.json()).toEqual({ isBookmarkedByUser: false });
});

test("concurrent removal reverses exactly the stored positions once", async () => {
  const before = await balances();
  await Promise.all([
    tables.Users.where({ id: bookmarker }).updateFirst({
      aura: Number(before[0]) + 3,
    }),
    tables.Users.where({ id: author }).updateFirst({
      aura: Number(before[1]) + 7,
    }),
    tables.Bookmarks.create({
      authorAura: 7,
      bookmarkerAura: 3,
      postId,
      userId: bookmarker,
    }),
  ]);

  const removed = await Promise.all([
    call(DELETE, "DELETE"),
    call(DELETE, "DELETE"),
  ]);
  expect(removed.map(({ status }) => status)).toEqual([200, 200]);
  expect(await bookmark()).toBeNull();
  expect(await balances()).toEqual(before);
  const entries = await ledger();
  expect(entries).toHaveLength(2);
  expectLedgerEntries(entries, -3, -7);
});

test("a legacy bookmark with zero positions keeps both balances unchanged", async () => {
  await tables.Bookmarks.create({ postId, userId: bookmarker });
  const before = await balances();
  const removed = await call(DELETE, "DELETE");
  expect(removed.status).toBe(200);
  expect(await bookmark()).toBeNull();
  expect(await balances()).toEqual(before);
  expect(await ledger()).toEqual([]);
});
