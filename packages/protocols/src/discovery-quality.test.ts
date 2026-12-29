import { expect, test } from "bun:test";

import {
  cacheCaptionRanks,
  isDiscoveryColdStart,
  matchesCaptionLanguage,
} from "./discovery-quality";

test("guests, empty accounts and weak incidental signals use engagement-qualified discovery", () => {
  expect(isDiscoveryColdStart([])).toBe(true);
  expect(
    isDiscoveryColdStart([], {
      authorWeights: { "bluesky:followed": 0.1 },
      tagWeights: { politics: 0.02 },
    })
  ).toBe(true);
  expect(isDiscoveryColdStart(["software"])).toBe(false);
  expect(isDiscoveryColdStart([], { tagWeights: { software: 0.3 } })).toBe(
    false
  );
  expect(
    isDiscoveryColdStart([], { authorWeights: { "bluesky:developer": 3 } })
  ).toBe(false);
  expect(isDiscoveryColdStart([], { tagWeights: { spam: Number.NaN } })).toBe(
    true
  );
});

test("a newly configured interest profile still needs engaged defaults until activity accumulates", () => {
  const seeded = { tagWeights: { software: 0.8 } };
  expect(isDiscoveryColdStart(["software"], seeded, 0)).toBe(true);
  expect(isDiscoveryColdStart(["software"], seeded, 2)).toBe(true);
  expect(isDiscoveryColdStart(["software"], seeded, 5)).toBe(false);
});

test("caption analysis is shared across readers, preserves close alternatives and expires", () => {
  let reads = 0;
  let clock = 0;
  const rank = cacheCaptionRanks(
    () => {
      reads += 1;
      return [
        ["spa", 1],
        ["fra", 0.81],
        ["eng", 0.6],
      ];
    },
    (body) => String(body.length),
    () => clock
  );
  const body = "Long original caption ".repeat(12);
  expect(matchesCaptionLanguage(body, [], ["es"], rank)).toBe(true);
  expect(matchesCaptionLanguage(body, [], ["en"], rank)).toBe(false);
  expect(matchesCaptionLanguage(body, [], ["fr"], rank)).toBe(true);
  expect(reads).toBe(1);
  clock += 300_000;
  expect(matchesCaptionLanguage(body, [], ["en"], rank)).toBe(false);
  expect(reads).toBe(2);
});
