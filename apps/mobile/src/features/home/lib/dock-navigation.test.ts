import { expect, test } from "bun:test";

import { dockTabState } from "./dock-navigation";

test("World is available before session hydration", () => {
  expect(dockTabState("/world", "/world", false, false)).toEqual({
    requiresLogin: false,
    selected: true,
  });
  expect(dockTabState("/world", "/world", false, true)).toEqual({
    requiresLogin: false,
    selected: true,
  });
});

test("nested pages select their section without matching unrelated prefixes", () => {
  expect(
    dockTabState("/messages/thread", "/messages", true, false).selected
  ).toBe(true);
  expect(dockTabState("/world-other", "/world", false, true).selected).toBe(
    false
  );
  expect(dockTabState("/world", "/", false, true).selected).toBe(false);
  expect(dockTabState("/", "/", false, true).selected).toBe(true);
});
