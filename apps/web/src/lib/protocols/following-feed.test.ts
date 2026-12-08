import { expect, mock, test } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";

import { post } from "./following-feed-fixtures";

mock.module("./service", () => ({
  readBlueskyProfileResource: () => {
    throw new Error("Merge tests supply their own author reader.");
  },
}));
const { mergeFollowingPage } = await import("./following-feed");

const members = ["did:web:a.test", "did:web:b.test"];

function state() {
  return {
    membership: "test",
    seen: [] as string[],
    sources: members.map((did) => ({
      cursor: null as string | null,
      did,
      exhausted: false,
      pending: [] as ExternalPost[],
      started: false,
    })),
  };
}
test("chronological merge replenishes each author before selecting the next head and removes duplicates and foreign reposts", async () => {
  const snapshot = state();
  const read = (did: string, cursor: string | null) =>
    did === members[0]
      ? {
          cursor: cursor ? null : "next",
          items: cursor
            ? [post(did, 8), post(did, 6)]
            : [post(did, 10), post("did:web:foreign.test", 50)],
        }
      : { cursor: null, items: [post(did, 9), post(did, 7)] };
  const first = await mergeFollowingPage(snapshot, read, 3);
  expect(
    first.items.map((item) => new Date(item.createdAt).getUTCSeconds())
  ).toEqual([10, 9, 8]);
  expect(first.hasMore).toBe(true);
  const second = await mergeFollowingPage(snapshot, read, 3);
  expect(
    second.items.map((item) => new Date(item.createdAt).getUTCSeconds())
  ).toEqual([7, 6]);
  expect(second.hasMore).toBe(false);
});

test("partial author outages keep healthy items and retry the failed source on continuation", async () => {
  const snapshot = state();
  const first = await mergeFollowingPage(snapshot, (did) => {
    if (did === members[0]) {
      throw new Error("offline");
    }
    return { cursor: null, items: [post(did, 2)] };
  });
  expect(first.partial).toBe(true);
  expect(first.items).toHaveLength(1);
  const recovered = await mergeFollowingPage(snapshot, (did) => ({
    cursor: null,
    items: [post(did, 1)],
  }));
  expect(recovered.items).toHaveLength(1);
  expect(recovered.hasMore).toBe(false);
  await expect(
    mergeFollowingPage(state(), () => Promise.reject(new Error("offline")))
  ).rejects.toThrow("following_unavailable");
});

test("foreign repost-only windows are advanced before choosing the chronological head", async () => {
  const snapshot = state();
  const result = await mergeFollowingPage(snapshot, (did, cursor) => {
    if (did !== members[0]) {
      return Promise.resolve({ cursor: null, items: [post(did, 9)] });
    }
    if (cursor) {
      return Promise.resolve({ cursor: null, items: [post(did, 12)] });
    }
    return Promise.resolve({
      cursor: "own-posts",
      items: [post("did:web:foreign.test", 20)],
    });
  });
  expect(
    result.items.map((item) => new Date(item.createdAt).getUTCSeconds())
  ).toEqual([12, 9]);
  expect(result.partial).toBe(false);
});
