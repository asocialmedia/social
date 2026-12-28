import { expect, test } from "bun:test";

import { mergeMastodonExclusions } from "@asm/protocols/discovery";

import {
  effectiveExclusions,
  restoredMastodonVisibility,
} from "./effective-exclusions";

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

test("remote mutes and undo preserve Bluesky exclusions, viewer isolation and active blocks", () => {
  const actor = "https://mastodon.social/users/test";
  const initial = new Set(["author:did:plc:a", `blocked:${actor}`]);
  const remote = { viewer: "alice", excluded: [`author:${actor}`] };
  expect(() => mergeMastodonExclusions("bob", initial, remote)).toThrow();
  const muted = mergeMastodonExclusions("alice", initial, remote);
  expect(muted.has(`author:${actor}`)).toBe(true);
  const restored = mergeMastodonExclusions("alice", muted, {
    viewer: "alice",
    excluded: [],
  });
  expect(restoredMastodonVisibility(initial, muted)).toBe(false);
  expect(restoredMastodonVisibility(muted, restored)).toBe(true);
  expect(restoredMastodonVisibility(initial, undefined)).toBe(false);
  expect(
    restoredMastodonVisibility(new Set([`post:${actor}/statuses/42`]), initial)
  ).toBe(true);
  expect(restored).toEqual(initial);
  expect(effectiveExclusions(restored).has(`author:${actor}`)).toBe(true);
});
