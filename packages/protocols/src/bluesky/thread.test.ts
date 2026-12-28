import { expect, test } from "bun:test";

import { blueskyThread, blueskyThreadSummary } from "./thread";

test("preview counts extended graphemes and splits on word boundaries", () => {
  const family = "👨‍👩‍👧‍👦";
  const text = "a".repeat(298) + family;
  expect(blueskyThread(text)).toEqual([{ characters: 299, text }]);
  const thread = blueskyThread(` ${text} next word   `);
  expect(thread.map((part) => part.text)).toEqual([text, "next word"]);
  expect(blueskyThreadSummary(thread)).toBe(
    "2 posts · Last post 9/300 characters"
  );
});

test("Thread preview respects both UTF-8 and grapheme limits", () => {
  const text = "👨‍👩‍👧‍👦".repeat(301);
  const parts = blueskyThread(text);
  expect(parts.map((part) => part.characters)).toEqual([120, 120, 61]);
  expect(parts.map((part) => part.text).join("")).toBe(text);
  expect(blueskyThread("x".repeat(3000))).toHaveLength(10);
  expect(blueskyThread("x".repeat(3001))).toEqual([]);
  expect(blueskyThread(`a${"\u0301".repeat(1500)}`)).toEqual([]);
  expect(blueskyThread("   ")).toEqual([]);
});
