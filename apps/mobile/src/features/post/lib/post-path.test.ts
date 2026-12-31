import { describe, expect, test } from "bun:test";

import { postMediaHref, resolvePostMediaIndex } from "./post-path";

describe("cached and refreshed fullscreen attachment selection", () => {
  const attachments = [{ id: "image" }, { id: "video" }];
  test("profile media IDs take precedence over a route index", () => {
    expect(resolvePostMediaIndex(attachments, 0, "video")).toBe(1);
  });
  test("deleted or missing media IDs fall back to a bounded route index", () => {
    expect(resolvePostMediaIndex(attachments, 9, "deleted")).toBe(1);
    expect(resolvePostMediaIndex(attachments, -1)).toBe(0);
    expect(resolvePostMediaIndex(attachments, 0)).toBe(0);
  });
  test("an empty or missing attachment list never enters a ready viewer", () => {
    expect(resolvePostMediaIndex([], 0)).toBeNull();
    expect(resolvePostMediaIndex(undefined, 0)).toBeNull();
  });
});

describe("feed and quoted gallery navigation", () => {
  test("Bluesky and Mastodon keep the original URI and attachment index", () => {
    for (const uri of [
      "at://did:plc:alice/app.bsky.feed.post/example",
      "https://social.example/@alice/123",
    ]) {
      expect(postMediaHref("card-id", 2, uri)).toEqual({
        pathname: "/external-media",
        params: { uri, index: "2" },
      });
    }
  });

  test("local media opens with the full post ID and zero-based index", () => {
    expect(postMediaHref("full-parent-post-id", 0)).toEqual({
      pathname: "/posts/[postId]/media/[index]",
      params: { postId: "full-parent-post-id", index: "0" },
    });
  });
});
