import { expect, test } from "bun:test";

import { inboxHref } from "./inbox-navigation";

test("opening another thread consumes a pending DM and drops the old search target", () => {
  const url = inboxHref(
    "dm=ada&c=old&mid=first&searchNav=1&filter=all",
    "new&dm=wrong"
  );
  expect(url).toBe("/messages?c=new%26dm%3Dwrong&filter=all");
});

test("returning to the inbox clears the conversation and jump without dropping other options", () => {
  expect(inboxHref("c=first&mid=5&searchNav=1", null)).toBe("/messages");
  expect(inboxHref("filter=dm&c=first&mid=5&searchNav=1", null)).toBe(
    "/messages?filter=dm"
  );
});

test("a repeated search hit can be selected again with its own history entry", () => {
  expect(
    inboxHref("c=one&mid=a&searchNav=1", "one", {
      messageId: "a",
      navigationId: "2",
    })
  ).toBe("/messages?c=one&mid=a&searchNav=2");
});
