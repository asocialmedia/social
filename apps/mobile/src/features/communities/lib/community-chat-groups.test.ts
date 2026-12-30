import { expect, test } from "bun:test";

import { chatDayLabel, chatGroup } from "./community-chat-groups";

const first = {
  createdAt: "2026-12-30T23:56:00",
  senderId: "a",
  deletedAt: null,
};
const next = { ...first, createdAt: "2026-12-30T23:59:00" };

test("chat combines short runs without losing date or author context", () => {
  expect(chatGroup(first)).toEqual({ startsDay: true, grouped: false });
  expect(chatGroup(next, first)).toEqual({ startsDay: false, grouped: true });
  expect(chatGroup({ ...next, senderId: "b" }, first).grouped).toBe(false);
  expect(
    chatGroup(next, { ...first, deletedAt: first.createdAt }).grouped
  ).toBe(false);
  expect(
    chatGroup(next, { ...first, createdAt: "2026-12-30T23:54:00" }).grouped
  ).toBe(false);
  expect(
    chatGroup({ ...next, createdAt: "2026-12-31T00:01:00" }, next)
  ).toEqual({ startsDay: true, grouped: false });
});
test("chat date labels use local calendar boundaries even across new year", () => {
  const now = new Date("2027-01-01T00:02:00");
  expect(chatDayLabel("2026-12-31T23:59:00", now)).toBe("Yesterday");
  expect(chatDayLabel("2027-01-01T00:00:00", now)).toBe("Today");
  expect(chatDayLabel(first.createdAt, now)).toContain("2026");
});
