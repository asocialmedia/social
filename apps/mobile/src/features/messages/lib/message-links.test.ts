import { test, expect } from "bun:test";

import { messageLinkSegments } from "./message-links";

test("only the final shared post is replaced, preserving links and punctuation in the caption", () => {
  const caption = "See https://example.org/a, then https://example.org/b.\n";
  const { segments, path } = messageLinkSegments(
    `${caption}https://asocialmedia.cc/posts/abc`
  );
  expect(path).toBeTruthy();
  expect(segments.map((segment) => segment.text).join("")).toBe(caption);
  expect(
    segments
      .filter((segment) => segment.kind === "link")
      .map((segment) => segment.url)
  ).toEqual(["https://example.org/a", "https://example.org/b"]);
});
