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
