import { expect, test } from "bun:test";

import { readVisibleAuthorPage } from "./author-page";

test("skip empty pages and pinned repeats without waiting after a visible post", async () => {
  const prior = [{ cursor: "a", items: [{ id: "pin" }] }];
  const calls: (string | null)[] = [];
  const result = await readVisibleAuthorPage(
    (cursor) => {
      calls.push(cursor);
      if (cursor === "a") {
        return Promise.resolve({ cursor: "b", items: [] });
      }
      if (cursor === "b") {
        return Promise.resolve({ cursor: "c", items: [{ id: "pin" }] });
      }
      return Promise.resolve({
        cursor: "d",
        items: [{ id: "new" }, { id: "new" }],
      });
    },
    "a",
    prior
  );
  expect(calls).toEqual(["a", "b", "c"]);
  expect(result).toEqual({ cursor: "d", items: [{ id: "new" }] });
});
test("preserve continuation after three empty pages", async () => {
  let n = 0;
  expect(
    await readVisibleAuthorPage(
      () => Promise.resolve({ cursor: String((n += 1)), items: [] }),
      null,
      []
    )
  ).toEqual({ cursor: "3", items: [] });
});
test("a cursor cycle back to an earlier window preserves the last post", async () => {
  expect(
    await readVisibleAuthorPage(
      () => Promise.resolve({ cursor: "old", items: [{ id: "last" }] }),
      "next",
      [
        { cursor: "old", items: [] },
        { cursor: "next", items: [] },
      ]
    )
  ).toEqual({ cursor: null, items: [{ id: "last" }] });
});

test("a Mastodon tab stops at one empty window and keeps the next cursor for automatic pagination", async () => {
  const calls: (string | null)[] = [];
  const page = await readVisibleAuthorPage(
    (cursor) => {
      calls.push(cursor);
      return Promise.resolve({ items: [], cursor: "42" });
    },
    null,
    [],
    1
  );
  expect(calls).toEqual([null]);
  expect(page).toEqual({ items: [], cursor: "42" });
});
