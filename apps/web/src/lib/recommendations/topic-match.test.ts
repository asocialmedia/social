import { expect, test } from "bun:test";

import { containsTopic } from "./topic-match";

test("literal topic matching retains Unicode, punctuation and later whole-word hits", () => {
  for (const term of [
    "rust",
    "c++",
    ".net",
    "machine learning",
    "日本",
    "a.b",
    "[x]",
    "𐐨",
    "a-a",
  ]) {
    const escaped = term.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const original = new RegExp(
      `(?:^|[^\\p{L}\\p{N}_])${escaped}(?=$|[^\\p{L}\\p{N}_])`,
      "u"
    );
    for (const left of ["", "_", "-", "ß", "中", "𐐀", "🔥", "9", "\n"]) {
      for (const right of ["", "_", "𐐨", "🔥", "s", "2", `s ${term}!`]) {
        const text = left + term + right;
        expect(containsTopic(text, term)).toBe(original.test(text));
      }
    }
  }
  expect(containsTopic("rusty rust", "rust")).toBe(true);
  expect(containsTopic("other", "")).toBe(false);
});
