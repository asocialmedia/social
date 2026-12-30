import { expect, test } from "bun:test";

import {
  containsLemmyShare,
  lemmyShareContent,
  lemmyShareTarget,
} from "@asm/ui/lib/lemmy-share";

test("only a complete Lemmy URL token suppresses inserting the shared link", () => {
  const url = "https://example.org/post/12";
  expect(containsLemmyShare(`Longer: ${url}3`, url)).toBe(false);
  expect(containsLemmyShare(`${url}?page=2`, url)).toBe(false);
  expect(containsLemmyShare(`https://example.test/?redirect=${url}`, url)).toBe(
    false
  );
  expect(containsLemmyShare(`Here\n${url}\nThanks`, url)).toBe(true);
  expect(containsLemmyShare(`See (${url}).`, url)).toBe(true);
});

test("publishing adds the attached canonical URL once and removal keeps the caption", () => {
  const url = "https://example.org/post/21";
  const share = lemmyShareTarget({ title: "Story", author: "Reader" }, url);
  expect(share.community).toBe("example.org");
  expect(lemmyShareContent("", share)).toBe(url);
  expect(lemmyShareContent(`See (${url}).`, share)).toBe(`See (${url}).`);
  expect(lemmyShareContent(`${url}0`, share)).toBe(`${url}0\n${url}`);
  expect(lemmyShareContent("Caption", null)).toBe("Caption");
});
