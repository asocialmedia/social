import { expect, test } from "bun:test";

import { initialRelatedPages, appendRelatedPage } from "./related-pages";

test("two community pages yield to global without forwarding a community cursor", () => {
  const page = { posts: [], nextCursor: "one" };
  const first = appendRelatedPage(initialRelatedPages(true), page, "excluded");
  expect(first.cursor).toBe("one");
  const next = appendRelatedPage(
    first,
    { ...page, nextCursor: "two" },
    "excluded"
  );
  expect(next).toMatchObject({ done: false, communityPages: 0, cursor: null });
  const global = appendRelatedPage(next, page, "excluded");
  expect(global.cursor).toBe("one");
  expect(appendRelatedPage(global, page, "excluded").done).toBe(true);
});
test("an empty community hands off immediately", () => {
  const page = { posts: [], nextCursor: null };
  const global = appendRelatedPage(initialRelatedPages(true), page, "excluded");
  expect(global.done).toBe(false);
  expect(appendRelatedPage(global, page, "excluded").done).toBe(true);
});

test("related pages exclude explicit rows and quoted content unless the viewer opts in", () => {
  const safe = {
    id: "safe",
    content: "hello",
    createdAt: "2026-12-18",
    userId: "author",
  };
  const adult = { ...safe, id: "adult", explicitContent: true };
  const page = {
    posts: [
      safe,
      adult,
      { ...safe, id: "quoted", parentPost: adult },
      { ...safe, id: "tagged", tags: [{ id: "tag", name: "nsfw" }] },
    ],
    nextCursor: "more",
  };
  for (const community of [true, false]) {
    const initial = initialRelatedPages(community);
    const filtered = appendRelatedPage(initial, page, "source");
    expect(filtered.posts).toEqual([safe]);
    expect(filtered.cursor).toBe("more");
    expect(appendRelatedPage(initial, page, "source", true).posts).toEqual(
      page.posts
    );
  }
});
