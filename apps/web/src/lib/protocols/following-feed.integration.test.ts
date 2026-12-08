import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";

import { closePrisma, prisma, redis, setExternalFollow } from "@asm/db";

import { post } from "./following-feed-fixtures";
import { followingStore } from "./following-store";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run following feed tests with bun run test --integration.");
}

const authors = ["did:web:following-a.test", "did:web:following-b.test"];
const viewers = new Set<string>();
let unavailable = false;
const requested: URLSearchParams[] = [];
mock.module("./service", () => ({
  readBlueskyProfileResource: (_kind: string, query: URLSearchParams) => {
    requested.push(query);
    return unavailable
      ? Promise.reject(new Error("offline"))
      : Promise.resolve({
          cursor: "tail",
          items: [post(query.get("actor") ?? "", 10)],
        });
  },
}));
const { readFollowingFeed } = await import("./following-feed");

async function createViewer(follows = authors) {
  const id = crypto.randomUUID();
  viewers.add(id);
  await prisma.orm.public.Users.create({
    displayName: "Following viewer",
    email: `${id}@example.test`,
    id,
    username: id,
  });
  for (const did of follows) {
    // oxlint-disable-next-line no-await-in-loop -- Each follow acquires the same serialized registry lock.
    await setExternalFollow(id, did, true, post(did, 1).author);
  }
  return id;
}

beforeEach(() => {
  requested.length = 0;
  unavailable = false;
});

afterEach(async () => {
  await prisma.orm.public.Users.where((row) =>
    row.id.in([...viewers])
  ).deleteAndCount();
  viewers.clear();
});

afterAll(async () => {
  await prisma.orm.public.ExternalAuthors.where((row) =>
    row.did.in(authors)
  ).deleteAndCount();
  redis.disconnect();
  await closePrisma();
});

function read(
  viewer: string,
  options: {
    cursor?: string | null;
    policy?: string;
    refresh?: boolean;
    cachedOnly?: boolean;
  } = {}
) {
  return readFollowingFeed(
    viewer,
    options.cursor ?? undefined,
    AbortSignal.timeout(1000),
    "fixture",
    options.policy ?? "default",
    options.refresh,
    false,
    options.cachedOnly
  );
}

test("Redis continuations cannot cross accounts, follow membership, or content policy", async () => {
  const viewer = await createViewer();
  const other = await createViewer();
  const first = await read(viewer, { policy: "v1" });
  expect(first.cursor).not.toBeNull();
  expect(requested.every((query) => query.get("pins") === "0")).toBe(true);
  await expect(
    read(other, { cursor: first.cursor, policy: "v1" })
  ).rejects.toThrow("expired_cursor");
  await expect(
    read(viewer, { cursor: first.cursor, policy: "v2" })
  ).rejects.toThrow("expired_cursor");
  await setExternalFollow(viewer, authors[0], false);
  await expect(
    read(viewer, { cursor: first.cursor, policy: "v1" })
  ).rejects.toThrow("expired_cursor");
});

test("no follows perform no upstream reads; cached heads are scoped to membership and viewer", async () => {
  const empty = await createViewer([]);
  const emptyPage = await read(empty);
  expect(emptyPage.items).toEqual([]);
  expect(requested).toHaveLength(0);
  const viewer = await createViewer([authors[0]]);
  const other = await createViewer([authors[0]]);
  const first = await read(viewer);
  const reads = requested.length;
  const cached = await read(viewer);
  expect(cached.items).toEqual(first.items);
  expect(requested).toHaveLength(reads);
  const uncached = await read(other, { cachedOnly: true });
  expect(uncached.items).toEqual([]);
  await setExternalFollow(viewer, authors[0], false);
  const unfollowed = await read(viewer);
  expect(unfollowed.items).toEqual([]);
});

test("refresh bypasses the cached head and a competing Redis lease blocks upstream fan-out", async () => {
  const viewer = await createViewer();
  const first = await read(viewer);
  unavailable = true;
  await expect(read(viewer, { refresh: true })).rejects.toThrow(
    "following_unavailable"
  );
  unavailable = false;
  requested.length = 0;
  const leaseKey = `build:${createHash("sha256").update(viewer).digest("hex")}`;
  const competingOwner = crypto.randomUUID();
  expect(await followingStore.acquire(leaseKey, competingOwner)).toBe(true);
  try {
    await expect(read(viewer, { refresh: true })).rejects.toThrow(
      "following_busy"
    );
    expect(requested).toHaveLength(0);
  } finally {
    await followingStore.release(leaseKey, competingOwner);
  }
  await setExternalFollow(viewer, authors[1], false);
  await expect(read(viewer, { cursor: first.cursor })).rejects.toThrow(
    "expired_cursor"
  );
});

test("Home's cached-only read never fans out on a cold miss", async () => {
  const viewer = await createViewer();
  const page = await read(viewer, { cachedOnly: true });
  expect(page.items).toEqual([]);
  expect(page.partial).toBe(true);
  expect(requested).toHaveLength(0);
});
