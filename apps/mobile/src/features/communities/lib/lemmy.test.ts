import { expect, test } from "bun:test";

import { filterLemmyDirectory } from "@asm/protocols/contracts";
import type { LemmyCommunity, LemmyPost } from "@asm/protocols/contracts";

import {
  firstLemmyPage,
  knownLemmyCursors,
  lemmyImageSource,
  lemmyPath,
  visibleLemmy,
} from "./lemmy";

const community: LemmyCommunity = {
  id: "https://example.org/c/science",
  ref: "community-ref",
  title: "Science",
  handle: "!science@example.org",
  description: "Latest research",
  category: "science-tech",
  icon: null,
  banner: null,
  subscribers: 25,
  posts: 11,
  activeMonthly: 8,
  nsfw: false,
};
const post: LemmyPost = {
  id: "https://example.org/post/1",
  ref: "post-ref",
  title: "No spoilers",
  author: "@a@example.org",
  body: "A discussion",
  published: "2026-10-01",
  url: null,
  image: null,
  linkTitle: null,
  linkDescription: null,
  score: 1,
  comments: 2,
  nsfw: true,
};

test("directory matches use ASM categories and never send local searches to the seed", () => {
  const communities = [
    community,
    {
      ...community,
      category: "music",
      title: "Singing",
      handle: "!sing@example.com",
      description: "Voice",
    },
  ];
  expect(
    filterLemmyDirectory(communities, "science-tech", " RESEARCH ")
  ).toEqual([community]);
  expect(filterLemmyDirectory(communities, "all", "!SCIENCE@EXAMPLE")).toEqual([
    community,
  ]);
  expect(filterLemmyDirectory(communities, "music", "Science")).toEqual([]);
  expect(lemmyPath({ kind: "directory" })).toBe("/api/protocols/lemmy");
});

test("only opaque refs and encoded sort cursors reach ASM", () => {
  expect(lemmyPath({ kind: "discussion", post: "opaque-ref" })).toBe(
    "/api/protocols/lemmy?post=opaque-ref"
  );
  expect(
    lemmyPath({
      kind: "feed",
      community: "opaque-ref",
      sort: "new",
      cursor: "x&show=1",
    })
  ).toBe(
    "/api/protocols/lemmy?community=opaque-ref&sort=new&cursor=x%26show%3D1"
  );
});

test("only the same-origin Lemmy media proxy can receive native credentials", () => {
  const base = "https://asm.test";
  const cookie = "session_token=test";
  const path = "/api/media/lemmy?ref=abc&slot=icon&revision=abc";
  for (const blocked of [
    null,
    "//example.org/image",
    "https://example.org/api/media/lemmy?ref=123",
    "/api/media/other?ref=1",
    "/api/media/lemmy/../private",
  ]) {
    expect(lemmyImageSource(blocked, base, cookie)).toBeNull();
  }
  expect(lemmyImageSource(path, base)).toEqual({ uri: base + path });
  expect(lemmyImageSource(path, base, cookie)).toMatchObject({
    uri: base + path,
    headers: { cookie, authorization: "Bearer test" },
  });
});

test("mature content is withheld in every reader without a confirmed opt-in", () => {
  const adult = { ...community, nsfw: true };
  const safe = { ...post, nsfw: false };
  const directory = { communities: [community, adult], partial: false };
  const thread = { community, post, comments: [], partial: false };
  const feed = { community, posts: [post, safe], nextCursor: null };
  expect(visibleLemmy(directory, false)).toEqual({
    communities: [community],
    partial: false,
  });
  expect(visibleLemmy(feed, false)).toEqual({ ...feed, posts: [safe] });
  expect(visibleLemmy({ ...feed, community: adult }, false)).toBeNull();
  expect(visibleLemmy(thread, false)).toBeNull();
  expect(
    visibleLemmy({ ...thread, community: adult, post: safe }, false)
  ).toBeNull();
  expect(visibleLemmy(thread, true)).toEqual(thread);
  expect(visibleLemmy(directory, true)).toEqual(directory);
});

test("a revisited page retains valid forward cursors and drops changed or cyclic continuations", () => {
  expect(knownLemmyCursors(firstLemmyPage, "next")).toEqual(["next"]);
  const cursors = ["two", "three", "four"];
  expect(knownLemmyCursors({ page: 1, cursors }, "two")).toEqual(cursors);
  expect(knownLemmyCursors({ page: 2, cursors }, "three")).toEqual(cursors);
  expect(knownLemmyCursors({ page: 2, cursors }, "new")).toEqual([
    "two",
    "new",
  ]);
  expect(knownLemmyCursors({ page: 3, cursors }, "two")).toEqual([
    "two",
    "three",
  ]);
  expect(knownLemmyCursors({ page: 2, cursors }, null)).toEqual(["two"]);
  expect(knownLemmyCursors(firstLemmyPage, null)).toEqual([]);
});
