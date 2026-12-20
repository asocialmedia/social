import { test, expect } from "bun:test";

import { coalesce, outboxOwner } from "./outbox";
import type { Pending } from "./outbox";
import { offlinePage, validSnapshot, cacheableBody } from "./policy";

const base = "https://asm.test";
test("offline snapshots only allow same-origin browsing, scoped pages and wrapped conversation detail", () => {
  for (const path of [
    "users/username/test",
    "communities/asm/chat/rooms/room/messages",
    "posts/bookmarked?cursor=2",
    "notifications",
    "messages/conversations/one",
    "gusts",
  ]) {
    const url = new URL(`${base}/api/${path}`);
    expect(offlinePage(url, base)).toBe(url.href);
  }
  for (const path of [
    "auth/get-session",
    "messages/identity",
    "messages/conversations/one/messages",
    "posts/latest",
    "communities/asm?invite=x",
    "users/test?token=a",
  ]) {
    expect(offlinePage(new URL(`${base}/api/${path}`), base)).toBeNull();
  }
  expect(
    offlinePage(new URL("https://asm.test.example/api/notifications"), base)
  ).toBeNull();
});
test("private, temporary, stale and future results cannot be restored", () => {
  for (const item of [
    { expiresAt: 1 },
    { viewOnce: true },
    { joinCode: "secret" },
    { incognitoSessionId: "123" },
    { encryptedPrivateKey: "x" },
  ]) {
    expect(cacheableBody(JSON.stringify(item))).toBe(false);
  }
  expect(
    cacheableBody(JSON.stringify({ expiresAt: null, viewOnce: false }))
  ).toBe(true);
  expect(validSnapshot(1, 1, 2)).toBe(false);
  expect(validSnapshot(2, 1, 2)).toBe(true);
  expect(validSnapshot(2, 1, 1)).toBe(false);
  expect(validSnapshot(2, 1, 86_400_002)).toBe(false);
});
test("queue scope separates users and environments, preserves text order and reduces toggles", () => {
  expect(outboxOwner(base, "a")).not.toBe(outboxOwner(base, "b"));
  expect(outboxOwner(base, "a")).not.toBe(outboxOwner(`${base}2`, "a"));
  const message: Pending = {
    created: 1,
    id: "a",
    kind: "message",
    conversationId: "thread",
    publicKey: "key",
    content: "hi",
  };
  const vote: Pending = {
    created: 2,
    id: "b",
    kind: "vote",
    postId: "post",
    value: 1,
  };
  const items = coalesce(
    [
      message,
      vote,
      { ...message, id: "c" },
      { ...vote, id: "d", commentId: "one" },
    ],
    { ...vote, id: "e", value: 0 }
  );
  expect(items.map((i) => i.id)).toEqual(["a", "c", "d", "e"]);
  expect(() =>
    coalesce(
      Array.from({ length: 50 }, () => message),
      message
    )
  ).toThrow();
});

test("replay preserves unsent work and ignores replaced or revoked actions", async () => {
  const { replayPending } = await import("./outbox");
  const actions: Pending[] = [
    "old",
    "blocked",
    "replaced",
    "sent",
    "timeout",
    "later",
  ].map((id) => ({
    id,
    created: id === "old" ? 0 : Date.now(),
    kind: "bookmark",
    postId: id,
    save: true,
  }));
  const results: string[] = [];
  const attempts: string[] = [];
  await replayPending(actions, {
    active: (id) => id !== "replaced",
    deliver: (item) => {
      attempts.push(item.id);
      if (item.id === "blocked") {
        throw Object.assign(new Error("Forbidden"), { status: 403 });
      }
      if (item.id === "timeout") {
        throw new Error("Network");
      }
      return Promise.resolve(true);
    },
    finish: (item, result) => results.push(`${item.id}-${result}`),
  });
  expect(attempts).toEqual(["blocked", "sent", "timeout"]);
  expect(results).toEqual(["old-expired", "blocked-rejected", "sent-sent"]);
});

test("logout deletes account snapshots and leaves unrelated files alone", async () => {
  const { isViewerSnapshot } = await import("./logout");
  for (const name of [
    "feed-cache-v1",
    "messages-ciphertext-v1-af5",
    "popup-profiles-v2",
    "post-details-v1",
    "explore-v1",
    "hackernews-v1",
    "scheduled-feed-head-v1",
    "viewed-home-v1-latest",
  ]) {
    expect(isViewerSnapshot(`asm-${name}.json`)).toBe(true);
  }
  expect(isViewerSnapshot("asm-other.json")).toBe(false);
});
