import { expect, test } from "bun:test";

import { QueryClient } from "@tanstack/react-query";

import {
  applyExternalStateToCaches,
  cachedExternalAuthor,
  cachedExternalPost,
  isExternalViewerQuery,
  patchExternalState,
  optimisticExternalState,
} from "./external-cache";

const uri = "at://did:plc:alice/app.bsky.feed.post/first";
const previous = {
  amplifications: 0,
  amplified: false,
  bookmarked: false,
  comments: 0,
  responses: 0,
};
const next = { ...previous, bookmarked: true, comments: 1 };
const post = { asm: previous, id: uri, source: "bluesky" };

test("optimistic amplify toggles are idempotent, preserve bookmarks and never make counts negative", () => {
  const amplified = optimisticExternalState(previous, {
    action: "amplify",
    active: true,
    uri,
  });
  expect(amplified).toEqual({
    ...previous,
    amplifications: 1,
    amplified: true,
  });
  expect(
    optimisticExternalState(amplified, { action: "amplify", active: true, uri })
  ).toEqual(amplified);
  expect(
    optimisticExternalState(amplified, {
      action: "amplify",
      active: false,
      uri,
    })
  ).toEqual(previous);
  expect(
    optimisticExternalState(previous, { action: "amplify", active: false, uri })
  ).toEqual(previous);
  expect(
    optimisticExternalState(amplified, {
      action: "bookmark",
      active: true,
      uri,
    })
  ).toEqual({ ...amplified, bookmarked: true });
});

test("local mutations survive detail and author detours without replacing feed pages", () => {
  const client = new QueryClient();
  const feed = {
    pageParams: [null],
    pages: [{ cursor: "opaque", items: [post] }],
  };
  const key = ["bluesky-discovery", "latest", "alice", "en-IN"];
  client.setQueryData(key, feed);
  client.setQueryData(["bluesky-discovery", "latest", "bob", "en-IN"], feed);
  client.setQueryData(["external-post", uri, "alice"], post);
  client.setQueryData(
    ["bluesky-author-feed", "did:plc:alice", "posts", "alice"],
    feed
  );
  client.setQueryData(["external-library", "alice", "bookmarks"], {
    pages: [{ items: [{ post, uri }] }],
  });
  applyExternalStateToCaches(client, "alice", uri, next);
  expect(client.getQueryData(key)).toEqual({
    ...feed,
    pages: [{ cursor: "opaque", items: [{ ...post, asm: next }] }],
  });
  expect(client.getQueryData(["external-post", uri, "alice"])).toEqual({
    ...post,
    asm: next,
  });
  expect(
    client.getQueryData([
      "bluesky-author-feed",
      "did:plc:alice",
      "posts",
      "alice",
    ])
  ).toEqual(client.getQueryData(key));
  expect(
    client.getQueryData(["external-library", "alice", "bookmarks"])
  ).toEqual({ pages: [{ items: [{ post: { ...post, asm: next }, uri }] }] });
  expect(
    client.getQueryData(["bluesky-discovery", "latest", "bob", "en-IN"])
  ).toEqual(feed);
  expect(client.getQueryState(key)?.isInvalidated).toBe(false);
  client.clear();
});

test("unrelated posts keep their reference and native post identities are untouched", () => {
  const native = { id: uri, user: { id: "local" } };
  expect(patchExternalState(native, uri, next)).toBe(native);
  const unrelated = {
    pages: [{ items: [{ ...post, id: `${uri}-different` }] }],
  };
  expect(patchExternalState(unrelated, uri, next)).toBe(unrelated);
});

test("profile navigation can reuse the author already loaded in a feed or hover card", () => {
  const author = {
    displayName: "Alice",
    handle: "alice.bsky.social",
    id: "did:plc:alice",
    labels: [],
    source: "bluesky",
    upstreamCounts: {},
    url: "https://bsky.app/profile/did:plc:alice",
  };
  expect(
    cachedExternalAuthor(
      { pages: [{ items: [{ ...post, author }] }] },
      author.id
    )
  ).toEqual(author);
  expect(cachedExternalAuthor(author, author.handle)).toEqual(author);
  expect(
    cachedExternalAuthor(
      { pages: [{ items: [{ ...post, author }] }] },
      "did:plc:other"
    )
  ).toBeUndefined();
});

test("unified bookmarks supply the external post only to their viewer", () => {
  const source = {
    author: {
      displayName: "Alice",
      handle: "alice.bsky.social",
      id: "did:plc:alice",
      labels: [],
      source: "bluesky",
      upstreamCounts: {},
      url: "https://bsky.app/profile/did:plc:alice",
    },
    createdAt: "2026-10-16T10:00:00.000Z",
    id: "at://did:plc:alice/app.bsky.feed.post/example",
    indexedAt: "2026-10-16T10:00:01.000Z",
    labels: [],
    languages: [],
    media: [],
    revision: "revision",
    segments: [{ text: "Hello" }],
    source: "bluesky",
    text: "Hello",
    upstreamCounts: { likes: 2, quotes: 0, replies: 1, reposts: 0 },
    url: "https://bsky.app/profile/did:plc:alice/post/example",
  };
  const data = { pages: [{ posts: [{ external: source }] }] };
  expect(
    isExternalViewerQuery(["post-feed", "bookmarks", "alice"], "alice")
  ).toBe(true);
  expect(
    isExternalViewerQuery(["post-feed", "bookmarks", "alice"], "bob")
  ).toBe(false);
  expect(cachedExternalPost(data, source.id)?.id).toBe(source.id);
  expect(
    cachedExternalPost(patchExternalState(data, source.id, next), source.id)
      ?.asm
  ).toEqual(next);
});

test("an interaction on another post cannot renew a dormant discovery page", async () => {
  const client = new QueryClient();
  const key = ["bluesky-discovery", "trending", "alice", "en"];
  client.setQueryData(
    key,
    { pages: [{ items: [post] }], pageParams: [null] },
    { updatedAt: 1 }
  );
  await client.invalidateQueries({ queryKey: key });
  applyExternalStateToCaches(client, "alice", `${uri}-other`, next);
  expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  expect(client.getQueryState(key)?.dataUpdatedAt).toBe(1);
  client.clear();
});
