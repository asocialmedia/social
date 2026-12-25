import { expect, test } from "bun:test";

import {
  birthdayPicker,
  changeBirthday,
  formatBirthday,
} from "./birthday-picker";

test("leap day requires an explicit new day when the year changes", () => {
  const leap = { year: "2000", month: "02", day: "29" };
  expect(birthdayPicker(leap).date).toBe("2000-02-29");
  expect(changeBirthday(leap, "year", "1900").day).toBe("");
  expect(changeBirthday({ ...leap, day: "31" }, "month", "04").day).toBe("");
  expect(formatBirthday("2000-02-29")).toBe("February 29, 2000");
});
test("only complete birthdays from 1900 through today can be saved", () => {
  const today = "2026-03-08";
  const parts = { year: "2026", month: "03", day: "08" };
  const { options, date } = birthdayPicker(parts, today);
  expect(date).toBe(today);
  expect(options.day.at(-1)).toBe("08");
  expect(options.month.at(-1)).toBe("03");
  expect(options.year.at(-1)).toBe("1900");
  for (const edit of [
    { year: "1899" },
    { year: "" },
    { month: "04" },
    { day: "09" },
  ]) {
    expect(birthdayPicker({ ...parts, ...edit }, today).date).toBe("");
  }
});
