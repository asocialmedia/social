import { expect, test } from "bun:test";

import { effectiveExclusions } from "./effective-exclusions";

test("blocking hides cached posts without changing mute or per-post choices", () => {
  const choices = new Set([
    "blocked:did:plc:a",
    "blocked:did:web:b",
    "author:did:web:b",
    "post:123",
  ]);
  const filtered = effectiveExclusions(choices);
  expect(filtered.has("author:did:plc:a")).toBe(true);
  expect(choices.has("author:did:plc:a")).toBe(false);
  choices.delete("blocked:did:plc:a");
  choices.delete("blocked:did:web:b");
  expect(effectiveExclusions(choices)).toEqual(
    new Set(["author:did:web:b", "post:123"])
  );
  expect(effectiveExclusions(choices)).toBe(choices);
});
