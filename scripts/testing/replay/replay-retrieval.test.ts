import { afterEach, expect, setSystemTime, test } from "bun:test";

import { generate } from "./replay-fixtures";
import { compareRetrieval, corroborationProbe } from "./replay-retrieval";

afterEach(() => setSystemTime());

test("one extra consistent vector erases an uncapped cluster before ranking", async () => {
  setSystemTime(generate("narrow", "personalized", 7, "holdout").now);
  const baseline = await compareRetrieval(7, 56);
  const denser = await compareRetrieval(8, 56);
  expect(baseline.cap).toBe(8);
  expect(baseline.vectorHits).toBe(7);
  expect(denser.vectorHits).toBe(0);
  expect(baseline.modes.narrow.extraEligible).toBeGreaterThan(0);
  expect(denser.modes.narrow.extraEligible).toBe(0);
  expect(baseline.modes.focused.extraEligible).toBe(0);
  expect(baseline.modes.muted.extraEligible).toBe(0);
  expect(baseline.modes.multilingual.extraEligible).toBeGreaterThan(
    baseline.modes.narrow.extraEligible
  );
  expect(baseline.modes.narrow.excludedFromDelivery).toBeGreaterThan(0);
  expect(baseline.modes.narrow.stale).toBe(1);
});

test("same-author peer examples cannot supply an independent missing anchor", () => {
  expect(corroborationProbe()).toEqual({
    missing: 0,
    singleAuthor: 0,
    twoAuthors: 0,
    independent: 1,
    expiredPeer: 0,
    weak: 0,
  });
});

test("a capped semantic result can survive policy without appearing in the head", async () => {
  setSystemTime(generate("narrow", "personalized", 7, "holdout").now);
  const before = await compareRetrieval(29, 213);
  const after = await compareRetrieval(30, 213);
  expect(before.vectorHits).toBe(15);
  expect(before.modes.narrow).toMatchObject({
    stale: 1,
    extraEligible: 10,
    extraHead: 0,
    lexicalFill: 20,
    hybridFill: 20,
    reasons: ["language", "hidden", "feedback", "suppressed"],
  });
  expect(before.modes.multilingual.extraEligible).toBe(11);
  expect(after.vectorHits).toBe(0);
  expect(after.modes.narrow.changedHead).toBe(0);
  expect(before.modes.focused.changedHead).toBe(0);
  expect(before.modes.muted.changedHead).toBe(0);
});
