import { expect, test } from "bun:test";

import { maySignMedia } from "./signing-policy";

test("private and view-once attachments never gain a public uploader signature", () => {
  const post = {
    messageConversationId: null,
    messageLifecycleProtected: false,
    messageViewOnce: false,
  };
  expect(maySignMedia(post)).toBe(true);
  expect(maySignMedia({ ...post, messageConversationId: "private" })).toBe(
    false
  );
  expect(maySignMedia({ ...post, messageLifecycleProtected: true })).toBe(
    false
  );
  expect(maySignMedia({ ...post, messageViewOnce: true })).toBe(false);
});
