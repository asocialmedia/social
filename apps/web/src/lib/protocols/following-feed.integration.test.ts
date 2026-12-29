import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";

import {
  cacheRedis,
  closePrisma,
  prisma,
  redis,
  setExternalFollow,
} from "@asm/db";

import { post } from "./following-feed-fixtures";
import { followingStore } from "./following-store";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run following feed tests with bun run test --integration.");
}

const mastodonActor = "https://mastodon.social/users/team";
const requests: string[] = [];
let withdrawn = "";
function mastodonStatus(second: number) {
  const time = new Date(Date.UTC(2026, 9, 17, 0, 0, second)).toISOString();
  const base = post(mastodonActor, second);
  return {
    ...base,
    source: "mastodon" as const,
    id: `${mastodonActor}/statuses/${second}`,
    url: `https://mastodon.social/@team/${second}`,
    revision: time,
    indexedAt: time,
    countersObservedAt: Date.now(),
    reading: {
      instance: "mastodon.social" as const,
      accountId: "12",
      statusId: String(second),
    },
    text: "Mastodon content must stay out of Redis continuations",
    author: {
      ...base.author,
      source: "mastodon" as const,
      handle: "team@mastodon.social",
      displayName: "Team",
      url: "https://mastodon.social/@team",
    },
  };
}
mock.module("./mastodon-service", () => ({
  readMastodonResource: ({
    actor,
    cursor,
  }: {
    actor: string;
    cursor?: string;
  }) => {
    if (actor !== mastodonActor) {
      throw new Error("Unexpected actor");
    }
    requests.push(cursor ?? "head");
    const before = Number(cursor ?? "41");
    const items = Array.from({ length: Math.min(20, before - 1) }, (_, index) =>
      mastodonStatus(before - index - 1)
    ).filter((item) => item.id !== withdrawn);
    return Promise.resolve({
      items,
      cursor: before > 21 ? String(before - 20) : null,
    });
  },
}));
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
const background: (() => Promise<void>)[] = [];
mock.module("next/server", () => ({
  after: (work: () => Promise<void>) => background.push(work),
}));
const { followedExternalRecommendations, sampledFollows } =
  await import("./follow-recommendations");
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
  requests.length = 0;
  withdrawn = "";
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
    row.did.in([...authors, mastodonActor])
  ).deleteAndCount();
  cacheRedis.disconnect();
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
    federated?: boolean;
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
    options.cachedOnly,
    options.federated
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
  requests.length = 0;
  withdrawn = "";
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

test("Following reads opted-in Mastodon authors beyond trends and rechecks the unconsumed tail after withdrawal", async () => {
  const viewer = await createViewer([]);
  await setExternalFollow(
    viewer,
    mastodonActor,
    true,
    mastodonStatus(1).author
  );
  const legacy = await read(viewer);
  expect(legacy.items).toHaveLength(0);
  expect(requests).toHaveLength(0);
  const first = await read(viewer, { federated: true });
  expect(first.items).toHaveLength(25);
  expect(first.items.at(-1)?.id).toBe(mastodonStatus(16).id);
  expect(requests).toEqual(["head", "21"]);
  expect(requested).toHaveLength(0);
  const owner = createHash("sha256").update(viewer).digest("hex");
  const continuation = await followingStore.get(
    `asm:protocols:following:${owner}:${first.cursor}`
  );
  expect(continuation).toBeString();
  expect(continuation).not.toContain("Mastodon content");
  await expect(read(viewer, { cursor: first.cursor })).rejects.toThrow(
    "expired_cursor"
  );
  withdrawn = mastodonStatus(15).id;
  const next = await read(viewer, { federated: true, cursor: first.cursor });
  expect(requests.at(-1)).toBe("16");
  expect(next.items).toHaveLength(14);
  expect(next.items[0]?.id).toBe(mastodonStatus(14).id);
  expect(next.cursor).toBeNull();
  await setExternalFollow(viewer, mastodonActor, false);
  await expect(
    read(viewer, { federated: true, cursor: first.cursor })
  ).rejects.toThrow("expired_cursor");
});

test("Home refreshes followed posts off the read path and an unfollow invalidates the window", async () => {
  const viewer = await createViewer();
  const home = () =>
    followedExternalRecommendations(
      viewer,
      true,
      AbortSignal.timeout(1000),
      "fixture",
      { revision: "1", includeExplicit: false }
    );
  const cold = await home();
  expect(cold.items).toEqual([]);
  expect(cold.partial).toBe(true);
  expect(requested).toHaveLength(0);
  await background.shift()?.();
  const warm = await home();
  expect(warm.items.map((entry) => entry.author.id).toSorted()).toEqual(
    authors
  );
  expect(requested).toHaveLength(2);
  await setExternalFollow(viewer, authors[0], false);
  const changed = await home();
  expect(changed.followed.has(authors[0])).toBe(false);
  expect(changed.items).toHaveLength(0);
  await background.shift()?.();
  const refreshed = await home();
  expect(refreshed.items.map((entry) => entry.author.id)).toEqual([authors[1]]);
});

test("social refresh covers long follow lists without deep reads", () => {
  const dids = Array.from({ length: 37 }, (_, i) => String(i));
  const selected = new Set<string>();
  for (let minute = 0; minute < 8; minute += 1) {
    const sample = sampledFollows(dids, minute * 60_000);
    expect(sample).toHaveLength(5);
    for (const did of sample) {
      selected.add(did);
    }
  }
  expect(selected).toEqual(new Set(dids));
  expect(sampledFollows([], 0)).toEqual([]);
});
