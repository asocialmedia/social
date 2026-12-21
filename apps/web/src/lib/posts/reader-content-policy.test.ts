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

test("mature communities cannot leak through a preview or reshare", () => {
  const community = { mature: true };
  const parentPost = { content: "photo", community };
  const share = { content: "link", communityShare: { community } };
  expect(postContentReadable(parentPost, false)).toBe(false);
  expect(postContentReadable(share, false)).toBe(false);
  expect(
    postsForReader([{ content: "reply", parentPost }], false)[0]?.parentPost
  ).toBeNull();
  expect(postContentReadable(parentPost, true)).toBe(true);
});
