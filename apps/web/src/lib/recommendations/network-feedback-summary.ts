export type Verification =
  | "unsupported"
  | "shortDwell"
  | "unverified"
  | "stale"
  | "external"
  | "native";

export type FeedbackOutcome = "accepted" | "ignored" | "unchanged" | "retry";

// Never include tokens, supplied event names or reader attributes in diagnostics.
export function networkFeedbackSummary(
  checks: readonly Verification[],
  outcomes: readonly FeedbackOutcome[]
) {
  const reasons = {
    unsupported: 0,
    shortDwell: 0,
    unverified: 0,
    stale: 0,
    external: 0,
    native: 0,
  };
  for (const reason of checks) {
    reasons[reason] += 1;
  }
  const results = { accepted: 0, ignored: 0, unchanged: 0, retry: 0 };
  for (const result of outcomes) {
    results[result] += 1;
  }
  return {
    unsupportedEvents: reasons.unsupported,
    shortDwells: reasons.shortDwell,
    unverifiedReceipts: reasons.unverified,
    staleReceipts: reasons.stale,
    verifiedExternal: reasons.external,
    verifiedNative: reasons.native,
    attempts: outcomes.length,
    accepted: results.accepted,
    ignored: results.ignored,
    unchanged: results.unchanged,
    retries: results.retry,
  };
}
