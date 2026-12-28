import { expect, mock, test } from "bun:test";

import { post } from "./following-feed-fixtures";

const original = post("did:plc:alice", 4);
const readPosts = mock(() => Promise.resolve([original]));
const authorize = mock(() =>
  Promise.resolve(new URL("https://bsky.test/start"))
);
const publish = mock(() => Promise.resolve());
const startMastodon = mock(() =>
  Promise.resolve({ url: "https://example.test/start" })
);
const writeMastodon = mock(() => Promise.resolve({ following: true }));

mock.module("server-only", () => ({}));
mock.module("@asm/db", () => ({ redis: {} }));
mock.module("./service", () => ({
  readBlueskyPosts: readPosts,
  readBlueskyThread: () => Promise.resolve({ post: original, replies: [] }),
  readBlueskyDiscovery: () =>
    Promise.resolve({ items: [original], cursor: null, partial: false }),
}));
mock.module("./mastodon-service", () => ({
  readMastodonResource: () =>
    Promise.resolve({ post: null, items: [], partial: true }),
}));
mock.module("./mastodon-oauth", () => ({ startMastodonOAuth: startMastodon }));
mock.module("./mastodon-write", () => ({ writeMastodon }));
mock.module("./oauth", () => ({
  createBlueskyOAuthClient: () => ({ authorize }),
}));
mock.module("./oauth-publish", () => ({ publishBlueskyInteraction: publish }));
const { socialSources } = await import("./source-adapters");
const context = { requestId: "request", signal: new AbortController().signal };

test("source reads bind the requested ID, propagate cancellation, and preserve partial threads", async () => {
  const { bluesky, mastodon } = socialSources;
  expect(await bluesky.lookup("wrong-id", context)).toBeNull();
  expect(await bluesky.lookup(original.id, context)).toEqual(original);
  expect(readPosts).toHaveBeenLastCalledWith(
    [original.id],
    context.signal,
    context.requestId
  );
  expect(await bluesky.discover({ mode: "latest" }, context)).toMatchObject({
    items: [original],
  });
  expect(await mastodon.thread("missing", context)).toEqual({
    post: null,
    replies: [],
    partial: true,
  });
  expect(bluesky.capabilities.write).toBe(true);
  expect(mastodon.capabilities.oauth).toBe(true);
});

test("OAuth starts and linked writes pass the authenticated principal only to the selected provider", async () => {
  const { bluesky, mastodon } = socialSources;
  const { signal } = context;
  const nonce = crypto.randomUUID();
  expect(
    await bluesky.oauth("alice", { handle: "@ALICE.TEST", nonce }, signal)
  ).toEqual({ url: "https://bsky.test/start" });
  expect(authorize).toHaveBeenCalledWith("alice.test", {
    signal,
    state: JSON.stringify({ nonce, userId: "alice" }),
  });
  expect(startMastodon).not.toHaveBeenCalled();
  await mastodon.oauth("bob", { instance: "social.test" }, signal);
  expect(startMastodon).toHaveBeenCalledWith(
    "bob",
    "social.test",
    signal,
    undefined
  );
  const input = { action: "amplify" as const, active: true, uri: original.id };
  await bluesky.write(
    "alice",
    { did: original.author.id, input, post: original },
    signal
  );
  expect(publish).toHaveBeenCalledWith(
    "alice",
    original.author.id,
    input,
    original
  );
  expect(writeMastodon).not.toHaveBeenCalled();
  const follow = {
    action: "follow" as const,
    active: true,
    actor: "https://social.test/users/alice",
  };
  await mastodon.write("bob", follow, signal);
  expect(writeMastodon).toHaveBeenCalledWith("bob", follow, signal);
});
