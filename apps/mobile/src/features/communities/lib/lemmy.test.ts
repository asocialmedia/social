import { expect, test } from "bun:test";

import { filterLemmyDirectory } from "@asm/protocols/contracts";
import type { LemmyCommunity, LemmyPost } from "@asm/protocols/contracts";

import {
  firstLemmyPage,
  resolveLemmyPage,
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

const secondPost = { ...post, id: "https://example.org/post/2", ref: "second" };
const thirdPost = { ...post, id: "https://example.org/post/3", ref: "third" };

test("rank changes and alternate refs cannot repeat a canonical post within or across feed pages", () => {
  const alternate = { ...post, ref: "other-seed" };
  const first = resolveLemmyPage(firstLemmyPage, {
    posts: [post, alternate],
    nextCursor: "two",
  });
  expect(first.posts).toEqual([post]);
  const second = resolveLemmyPage(
    { page: 2, history: first.history },
    {
      posts: [secondPost, alternate],
      nextCursor: "three",
    }
  );
  expect(second.posts).toEqual([secondPost]);
  const third = resolveLemmyPage(
    { page: 3, history: second.history },
    {
      posts: [secondPost, thirdPost, post],
      nextCursor: null,
    }
  );
  expect(third.posts).toEqual([thirdPost]);
  expect(third.history).toEqual([
    { ids: [post.id] },
    { cursor: "two", ids: [secondPost.id] },
    { cursor: "three", ids: [thirdPost.id] },
  ]);
  const back = resolveLemmyPage(
    { page: 1, history: third.history },
    {
      posts: [thirdPost, post],
      nextCursor: "two",
    }
  );
  expect(back.posts).toEqual([thirdPost, post]);
  expect(back.history).toHaveLength(3);
  const jumped = resolveLemmyPage(
    { page: 3, history: back.history },
    {
      posts: [thirdPost, secondPost, post],
      nextCursor: null,
    }
  );
  expect(jumped.posts).toEqual([]);
  // A new sort or viewer starts with a pristine history.
  expect(
    resolveLemmyPage(firstLemmyPage, {
      posts: [secondPost, post],
      nextCursor: null,
    }).posts
  ).toEqual([secondPost, post]);
});

test("revisiting a cursor replaces its IDs and retires stale or cyclic continuations", () => {
  const history = [
    { ids: [post.id] },
    { cursor: "two", ids: [secondPost.id] },
    { cursor: "three", ids: [thirdPost.id] },
    { cursor: "four", ids: [] },
  ];
  const revisit = (nextCursor: string | null) =>
    resolveLemmyPage({ page: 2, history }, { posts: [thirdPost], nextCursor });
  const changed = revisit("new");
  expect(changed.history).toEqual([
    { ids: [post.id] },
    { cursor: "two", ids: [thirdPost.id] },
    { cursor: "new", ids: [] },
  ]);
  expect(
    resolveLemmyPage(
      { page: 3, history: changed.history },
      {
        posts: [thirdPost, secondPost],
        nextCursor: "two",
      }
    )
  ).toEqual({
    posts: [secondPost],
    history: [
      { ids: [post.id] },
      { cursor: "two", ids: [thirdPost.id] },
      { cursor: "new", ids: [secondPost.id] },
    ],
  });
  expect(revisit(null).history).toHaveLength(2);
  expect(revisit("two").history).toHaveLength(2);
  expect(revisit("three").history).toHaveLength(4);
});
