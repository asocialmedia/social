import { expect, test } from "bun:test";

import { postContentReadable, postsForReader } from "./reader-content-policy";

test("post details and response branches recheck text and inherited previews, preserving opted-in access", () => {
  const unsafe = { content: "#porn", explicitContent: false, id: "unsafe" };
  const safe = {
    content: "TypeScript tutorial",
    id: "safe",
    parentPost: unsafe,
  };
  expect(postContentReadable(unsafe, false)).toBe(false);
  expect(postContentReadable(unsafe, true)).toBe(true);
  expect(postsForReader([safe, unsafe], false)).toEqual([
    { ...safe, parentPost: null },
  ]);
  expect(postsForReader([unsafe], true)).toEqual([unsafe]);
  expect(
    postContentReadable({ content: "ordinary", moderated: true }, true)
  ).toBe(false);
});
