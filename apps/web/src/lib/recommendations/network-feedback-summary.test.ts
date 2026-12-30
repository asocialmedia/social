import { expect, test } from "bun:test";

import { networkFeedbackSummary } from "./network-feedback-summary";

test("feedback verification reasons and terminal outcomes each reconcile to the batch size", () => {
  const summary = networkFeedbackSummary(
    [
      "unsupported",
      "shortDwell",
      "unverified",
      "stale",
      "external",
      "native",
      "native",
    ],
    [
      "ignored",
      "ignored",
      "ignored",
      "ignored",
      "accepted",
      "unchanged",
      "retry",
    ]
  );
  expect(summary).toEqual({
    unsupportedEvents: 1,
    shortDwells: 1,
    unverifiedReceipts: 1,
    staleReceipts: 1,
    verifiedExternal: 1,
    verifiedNative: 2,
    attempts: 7,
    accepted: 1,
    unchanged: 1,
    ignored: 4,
    retries: 1,
  });
});

test("an all-external batch has no denominator for native decision coverage", () => {
  expect(
    networkFeedbackSummary(["external", "external"], ["accepted", "ignored"])
  ).toMatchObject({
    attempts: 2,
    verifiedNative: 0,
    verifiedExternal: 2,
    unverifiedReceipts: 0,
    ignored: 1,
  });
});
