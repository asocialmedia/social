import { expect, test } from "bun:test";

import { externalEngagementFeedback } from "./engagement-feedback";

test("federated actions announce the confirmed value in both directions", () => {
  const saved = { amplified: false, bookmarked: true };
  const boosted = { amplified: true, bookmarked: false };
  expect(externalEngagementFeedback("bookmark", saved)?.title).toBe(
    "Bookmarked"
  );
  expect(externalEngagementFeedback("bookmark", boosted)?.title).toBe(
    "Bookmark Removed"
  );
  expect(externalEngagementFeedback("amplify", boosted)?.title).toBe("+1 Aura");
  expect(externalEngagementFeedback("amplify", saved)?.title).toBe(
    "Amplification Removed"
  );
});

test("sync retry and discussion actions never get a second success toast", () => {
  const failed = { amplified: true, bookmarked: true, upstream: "failed" };
  expect(externalEngagementFeedback("bookmark", failed)).toBeNull();
  expect(externalEngagementFeedback("amplify", failed)).toBeNull();
  expect(
    externalEngagementFeedback("comment", { ...failed, upstream: "synced" })
  ).toBeNull();
});
