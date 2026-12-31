import { expect, test } from "bun:test";
import { createHash } from "node:crypto";

import { presentationForNotice } from "./gallery-notice";
import { isVisibleChatPush } from "./visible-chat";

test("a foreground DM is silent only in the exact thread being read", () => {
  const data = {
    path: "/messages",
    focus: `salt.${createHash("sha256").update("salt:one").digest("hex")}`,
  };
  expect(isVisibleChatPush(data, "/messages/one", true)).toBe(true);
  expect(isVisibleChatPush(data, "/messages/one", false)).toBe(false);
  expect(isVisibleChatPush(data, "/messages/two", true)).toBe(false);
  expect(isVisibleChatPush(data, "/messages", true)).toBe(false);
  expect(isVisibleChatPush({ path: "/messages" }, "/messages/one", true)).toBe(
    false
  );
  expect(isVisibleChatPush(undefined, "/messages/one", true)).toBe(false);
  expect(presentationForNotice("id", true)).toEqual({
    shouldPlaySound: false,
    shouldSetBadge: false,
    shouldShowBanner: false,
    shouldShowList: false,
  });
});

test("Dens and chat threads compare their destinations, ignoring the message anchor", () => {
  const den = { path: "/messages?c=den-1" };
  expect(isVisibleChatPush(den, "/messages/den-1", true)).toBe(true);
  expect(isVisibleChatPush(den, "/messages/den-2", true)).toBe(false);
  const path = "/a/test/chat/general/threads/topic";
  const push = { path: `${path}?message=latest` };
  expect(isVisibleChatPush(push, path, true)).toBe(true);
  expect(isVisibleChatPush(push, "/a/test/chat/general", true)).toBe(false);
  expect(isVisibleChatPush(push, path, false)).toBe(false);
  expect(
    isVisibleChatPush({ path: "/notifications" }, "/notifications", true)
  ).toBe(false);
});
