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

test("chat dividers show the full local date across a year boundary", () => {
  for (const iso of ["2026-12-31T23:59:00", "2027-01-01T00:00:00"]) {
    expect(chatDayLabel(iso)).toBe(
      new Intl.DateTimeFormat(undefined, { dateStyle: "full" }).format(
        new Date(iso)
      )
    );
  }
});
