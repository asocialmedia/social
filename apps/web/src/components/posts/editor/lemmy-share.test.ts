import { expect, test } from "bun:test";

import { containsLemmyShare } from "@asm/ui/lib/lemmy-share";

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
