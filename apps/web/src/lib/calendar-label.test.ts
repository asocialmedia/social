import { expect, test } from "bun:test";

import { format } from "date-fns";

import { calendarLabel, messageDay } from "./calendar-label";

test("calendar labels retain the existing date-fns output", () => {
  for (const month of Array.from({ length: 12 }, (_, index) => index)) {
    for (const hour of [0, 1, 11, 12, 13, 23]) {
      const date = new Date(
        2024,
        month,
        month === 1 ? 29 : 9,
        hour,
        hour === 23 ? 59 : 3
      );
      for (const pattern of [
        "MMM d",
        "MMM d, yyyy",
        "MMMM d, yyyy",
        "MMM yyyy",
        "MMMM yyyy",
        "d MMM yyyy",
        "h:mm a",
      ] as const) {
        expect(calendarLabel(date, pattern)).toBe(format(date, pattern));
      }
    }
  }
  expect(() => calendarLabel(new Date(Number.NaN), "MMM d")).toThrow(
    RangeError
  );
});

test("message days stay local across year and daylight saving boundaries", () => {
  const now = new Date(2026, 0, 1, 0, 15);
  expect(messageDay(new Date(2026, 0, 1, 23), now)).toBe("Today");
  expect(messageDay(new Date(2025, 11, 31, 0), now)).toBe("Yesterday");
  expect(messageDay(new Date(2025, 11, 30), now)).toBe("Dec 30, 2025");
  expect(
    messageDay(new Date(2026, 2, 8, 0, 30), new Date(2026, 2, 9, 0, 15))
  ).toBe("Yesterday");
  expect(
    messageDay(new Date(2026, 10, 1, 0, 15), new Date(2026, 10, 2, 0, 45))
  ).toBe("Yesterday");
});
