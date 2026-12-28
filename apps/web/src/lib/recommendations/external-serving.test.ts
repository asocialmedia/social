import { expect, test } from "bun:test";

import { externalServingReports } from "./external-serving";

const at = { source: "bluesky", createdAt: "2026-12-01T12:00:00Z" } as const;
const federated = {
  source: "mastodon",
  createdAt: "2026-12-02T12:00:00Z",
} as const;

test("mixed delivery attributes age, interest and safety decisions to the right source", () => {
  const reports = externalServingReports({
    selection: "all",
    eligible: [at, federated, federated],
    safe: [at, federated],
    delivered: [federated, at],
    matches: (post) => post.source === "mastodon",
  });
  expect(reports).toEqual([
    {
      source: "bluesky",
      items: 1,
      eligible: 1,
      matches: 0,
      newestAt: Date.parse(at.createdAt),
      reason: undefined,
      withheld: 0,
    },
    {
      source: "mastodon",
      items: 1,
      eligible: 2,
      matches: 1,
      newestAt: Date.parse(federated.createdAt),
      reason: "safety_pending_or_restricted",
      withheld: 1,
    },
  ]);
});

test("a Bluesky outage does not label Mastodon deliveries as degraded", () => {
  const reports = externalServingReports({
    selection: "all",
    blueskyReason: "unavailable",
    eligible: [federated],
    safe: [federated],
    delivered: [federated],
  });
  expect(
    reports.map(({ source, items, reason }) => [source, items, reason])
  ).toEqual([
    ["bluesky", 0, "unavailable"],
    ["mastodon", 1, undefined],
  ]);
});

test("single-source requests only report the selected provider, even for empty pages", () => {
  for (const selection of ["bluesky", "mastodon"] as const) {
    const reports = externalServingReports({
      selection,
      eligible: [],
      safe: [],
      delivered: [],
    });
    expect(reports).toEqual([
      {
        source: selection,
        items: 0,
        eligible: 0,
        withheld: 0,
        newestAt: 0,
        matches: undefined,
        reason: "no_eligible_matches",
      },
    ]);
  }
});
