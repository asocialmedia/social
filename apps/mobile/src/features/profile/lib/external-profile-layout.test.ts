import { expect, test } from "bun:test";

import { externalProfileLayout } from "./external-profile-layout";

test("profile actions fit beside the avatar only with room for both labels", () => {
  expect(externalProfileLayout(412, 1, true).besideAvatar).toBe(true);
  expect(externalProfileLayout(360, 1, true)).toMatchObject({
    besideAvatar: false,
    stackedActions: false,
  });
  expect(externalProfileLayout(320, 1, false).besideAvatar).toBe(true);
});

test("large fonts give labels full rows and keep all tabs reachable", () => {
  expect(externalProfileLayout(412, 2, true)).toEqual({
    besideAvatar: false,
    stackedActions: true,
    stackedStats: true,
    scrollTabs: true,
  });
  expect(externalProfileLayout(800, 2, true).stackedActions).toBe(false);
});

test("account options reserve room next to the network action", () => {
  expect(externalProfileLayout(412, 1, true, true).besideAvatar).toBe(false);
  expect(externalProfileLayout(320, 1, true, true).stackedActions).toBe(true);
  expect(externalProfileLayout(500, 1, true, true).besideAvatar).toBe(true);
});
