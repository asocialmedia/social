import { expect, test } from "bun:test";

import { nativeCommunityChatEnabled } from "./community-chat-features";

test("native enables community chat in local and CI releases and respects the release switch", () => {
  expect(nativeCommunityChatEnabled()).toBe(true);
  expect(nativeCommunityChatEnabled("")).toBe(true);
  expect(nativeCommunityChatEnabled("true")).toBe(true);
  expect(nativeCommunityChatEnabled("false")).toBe(false);
  expect(nativeCommunityChatEnabled("invalid")).toBe(false);
});
