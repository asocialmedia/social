// Deliberately exercise rejection of unsafe source links.
// oxlint-disable no-script-url
import { expect, test } from "bun:test";

import { normalizePost } from "./bluesky/normalize";
import { postViewSchema } from "./bluesky/schemas";
import {
  authorFeedDisplay,
  discoveryPageSchema,
  mixFeedItems,
  externalFeedbackSchema,
  externalFeedbackKey,
  filterExternalRecommendations,
  externalReplyTarget,
} from "./discovery";
import { postFixture } from "./testing/fixtures";

const external = normalizePost(postViewSchema.parse(postFixture));

test("responding keeps the canonical external parent and original author preview", () => {
  const target = externalReplyTarget(external);
  expect(target.externalSource).toBe(external);
  expect(target.externalParentUri).toBe(external.id);
  expect(target.content).toBe(external.text);
  expect(target.username).toBe(external.author.handle);
  expect(target.avatarUrl).toBe(external.author.avatarUrl ?? null);
  expect("parentPostId" in target).toBe(false);
});
const options = {
  createdAt: (post: { createdAt: string }) => post.createdAt,
  id: (post: { id: string }) => post.id,
  latest: true,
  source: "all" as const,
};

test("Latest merges source timestamps without manufacturing asocialmedia identities", () => {
  const native = [{ createdAt: "2026-10-15T00:00:00.000Z", id: "local" }];
  const items = mixFeedItems(native, [external], options);
  expect(items.map((item) => item.kind)).toEqual(["bluesky", "asm"]);
  expect(items[0]?.value).toBe(external);
});

test("ranked blending keeps native order and deduplicates external originals", () => {
  const native = [
    { createdAt: "2026-10-10T00:00:00.000Z", id: "a" },
    { createdAt: "2026-10-15T00:00:00.000Z", id: "b" },
  ];
  const rows = mixFeedItems(native, [external, external], {
    ...options,
    latest: false,
  });
  expect(rows.map((row) => row.id)).toEqual([
    "asm:a",
    `bluesky:${external.id}`,
    "asm:b",
  ]);
});

test("source filters exclude the other network", () => {
  const native = [{ createdAt: external.createdAt, id: "local" }];
  expect(
    mixFeedItems(native, [external], { ...options, source: "asm" }).map(
      (item) => item.kind
    )
  ).toEqual(["asm"]);
  expect(
    mixFeedItems(native, [external], { ...options, source: "bluesky" }).map(
      (item) => item.kind
    )
  ).toEqual(["bluesky"]);
});

test("discovery boundary rejects unsafe links and incomplete remote data", () => {
  expect(
    discoveryPageSchema.safeParse({
      cursor: null,
      items: [{ ...external, url: "javascript:alert(1)" }],
      partial: false,
    }).success
  ).toBe(false);
  expect(
    discoveryPageSchema.safeParse({
      cursor: null,
      items: [{ id: external.id }],
      partial: false,
    }).success
  ).toBe(false);
});

test("not-interested feedback filters a post without changing source counts", () => {
  const originalCounts = { ...external.upstreamCounts };
  const next = { ...external, id: `${external.id}2` };
  const feedback = {
    authorId: external.author.id,
    postId: external.id,
    scope: "post" as const,
  };
  const excluded = new Set([externalFeedbackKey(feedback)]);
  expect(filterExternalRecommendations([external, next], excluded)).toEqual([
    next,
  ]);
  expect(external.upstreamCounts).toEqual(originalCounts);
  excluded.delete(externalFeedbackKey(feedback));
  expect(filterExternalRecommendations([external, next], excluded)).toEqual([
    external,
    next,
  ]);
});

test("muting an external author filters their future posts across modes", () => {
  const sameAuthor = { ...external, id: `${external.id}2` };
  const otherAuthor = {
    ...external,
    author: { ...external.author, id: "did:plc:another" },
    id: `${external.id}3`,
  };
  const excluded = new Set([
    externalFeedbackKey({
      authorId: external.author.id,
      postId: external.id,
      scope: "author",
    }),
  ]);
  expect(
    filterExternalRecommendations([external, sameAuthor, otherAuthor], excluded)
  ).toEqual([otherAuthor]);
  expect(filterExternalRecommendations([external], new Set())).toEqual([
    external,
  ]);
});

test("feedback cannot target asocialmedia IDs or unsupported feedback types", () => {
  expect(
    externalFeedbackSchema.safeParse({
      authorId: "did:plc:alice",
      postId: "local-asm-id",
      scope: "post",
    }).success
  ).toBe(false);
  expect(
    externalFeedbackSchema.safeParse({
      authorId: "did:plc:alice",
      postId: "at://did:plc:alice/app.bsky.feed.post/abc",
      scope: "vote",
    }).success
  ).toBe(false);
});

test("a sparse network cannot reserve the first ranked slot for an old post", () => {
  const old = new Date(Date.now() - 6 * 86_400_000).toISOString();
  const fresh = new Date().toISOString();
  const native = [
    { id: "old", createdAt: old },
    { id: "recent", createdAt: fresh },
  ];
  const remote = Array.from({ length: 25 }, (_, i) => ({
    ...external,
    id: `remote-${i}`,
    createdAt: fresh,
  }));
  const rows = mixFeedItems(native, remote, { ...options, latest: false });
  expect(rows[0]?.kind).toBe("bluesky");
  expect(rows[1]?.id).toBe("asm:recent");
  expect(rows[8]?.id).toBe("asm:old");
  expect(new Set(rows.map((item) => item.id)).size).toBe(27);
  expect(rows.at(-1)?.id).toBe("bluesky:remote-24");
  expect(
    mixFeedItems(native, remote, {
      ...options,
      latest: false,
      source: "asm",
    }).map((r) => r.id)
  ).toEqual(["asm:old", "asm:recent"]);
});
test("stale upstream posts also yield to fresh native posts without being lost", () => {
  const native = ["a", "b"].map((id) => ({
    id,
    createdAt: new Date().toISOString(),
  }));
  const rows = mixFeedItems(
    native,
    [
      {
        ...external,
        createdAt: new Date(Date.now() - 5 * 86_400_000).toISOString(),
      },
    ],
    { ...options, latest: false }
  );
  expect(rows.map((row) => row.kind)).toEqual(["asm", "asm", "bluesky"]);
});

test.each(["posts", "replies", "media"] as const)(
  "web and native %s tabs choose a single state on empty pages, retries and completion",
  (tab) => {
    const empty = { count: 0, tab, loading: false, failed: false, more: false };
    expect(authorFeedDisplay(empty)).toMatchObject({
      kind: "empty",
      action: null,
    });
    expect(authorFeedDisplay({ ...empty, more: true })).toMatchObject({
      kind: "empty",
      action: `Check older ${tab}`,
    });
    for (const count of [0, 2]) {
      const page = { ...empty, count, more: true };
      expect(
        authorFeedDisplay({ ...page, failed: true, loading: true }).kind
      ).toBe("error");
      expect(authorFeedDisplay({ ...page, failed: true }).kind).toBe("error");
      expect(authorFeedDisplay({ ...page, loading: true }).kind).toBe(
        "loading"
      );
    }
    expect(authorFeedDisplay({ ...empty, count: 1, more: true }).kind).toBe(
      "more"
    );
    expect(authorFeedDisplay({ ...empty, count: 1 }).kind).toBe("done");
  }
);
