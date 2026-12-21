import { expect, test } from "bun:test";

import { adult, correctBirthday, readAge } from "./age";

test("absent, legacy and invalid birthday data cannot establish eligibility", () => {
  for (const data of [
    null,
    { showExplicitContent: true },
    { adult: true },
    { privateBirthday: { date: "2001-02-29", edits: 0 } },
  ]) {
    expect(adult(readAge(data))).toBe(false);
  }
  for (const date of ["2025-02-29", "2027-01-01", "2000-1-1"]) {
    expect(correctBirthday(undefined, date, "2026-03-01")).toBeNull();
  }
});
test("birthday boundaries and correction limits", () => {
  const minor = { date: "2008-02-29", edits: 0 };
  expect(adult(minor, "2026-02-28")).toBe(false);
  expect(adult(minor, "2026-03-01")).toBe(true);
  expect(correctBirthday(minor, "1994-01-01", "2026-02-28")).toBeNull();
  expect(correctBirthday({ ...minor, edits: 2 }, "2009-01-01")).toBeNull();
  expect(correctBirthday(minor, "2009-01-01")?.edits).toBe(1);
});
