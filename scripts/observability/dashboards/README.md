# Cumulative OTLP panels

The counter and histogram queries group each series by its hash and start time so process restarts remain independent. For series already active when the window began, the first visible export is the baseline. For new series the baseline is zero, including when there is only one export.

OpenObserve substitutes `$__range_ms` with the panel duration in milliseconds. When running SQL directly, substitute the duration yourself. The latest export across the stream anchors the end of the window. The expression converts the export timestamp from microseconds and the duration from milliseconds to match the nanosecond OTLP start time. For sparse or delayed streams the effective start can precede the requested start by the time since the last export. Use the panels for operational trends, not exact accounting.

### Discovery investigations

Use [the offline replay guide](../../../docs/architecture/recommendation-replay.md) alongside the feed panels. Split `feed.discovery.coverage` by release, mode, content, refresh and expansion before comparing matched, review-input, eligible and delivered counts. Keep absent fields separate. Reconcile `post.views.batch` outcomes by client independently of recommendation events. No new metric labels or production streams are emitted by replay.

The [inventory check](../../../docs/architecture/inventory-reconciliation.md) uses generated observations. Compare live candidate counts only against independent evidence from the same decision window. For World previews, group changes in `asm_world_thumbnails` by outcome and process start. Separate pending review, a withheld verdict, deferred acquisition and fetch failures. Counters include background work. They cannot be used as a count of failed visible images.

### Recommendation joins

Choose one release and UTC window. Confirm the field types in the stream schema first.

```sql
SELECT count(*) AS batches, sum(cast(attempts AS bigint)) AS attempted,
       sum(cast(withRequest AS bigint)) AS requested,
       sum(cast(joined AS bigint)) AS resolved
FROM asm_web_logs WHERE event = 'recommendations.accepted'
```

These are ASM event attempts after missing posts and repeated impressions within a batch are removed. Resolved counts require server context. Divide resolved by requested for lookup coverage and by attempted for overall coverage, leaving empty denominators unknown. Check that resolved never exceeds requested or attempted. Investigate changes alongside `recommendations.rate_limited`, session changes and exposure expiry. Successful replays can still appear twice. All-stale batches, signed network feedback, public counts, distinct inserts and rendered-but-unsent events are outside this measure. No viewer or post dimensions are needed.

Native Home and Gusts retries can increase the number of accepted attempts without increasing unique rows. Check the viewer mismatch test before interpreting a release comparison. The current aggregate cannot distinguish a process exit before sending from a reader who never met the visibility threshold.

The extended `recommendations.accepted` rows report `impressionAttempts` and `impressionJoins` after batch deduplication. Count `recoveredReceipts` separately. These events already existed when the exposure lookup failed. The counters cannot distinguish every database conflict from an insertion. Never equate them with unique impressions. Compare only releases with these fields.

### Network feedback

Use the [receipt checks](../../../docs/architecture/feedback-reconciliation.md) before diagnosing delivery loss. Count unique committed signals separately from attempts and unchanged retries. An ignored impression can have valid attribution without updating a profile. A public count increment is a separate claim.

Group `network.feedback` by deployment window and platform. Compare sums of `signedDecisions` and `verifiedNative` for signed snapshot coverage among verified ASM receipts. Report `signedHead` (slots 0–19), `signedImpressions`, `attempts`, `retries` and `accepted` separately. Attempts include unsupported and expired submissions. The signed counts refer to verified observations including retries, before client mixing. They cannot measure unique views or establish display order. Never join by subtracting another endpoint's counters. Keep an empty denominator unknown.

For the extended event schema, reconcile each batch twice. The sum of `unsupportedEvents`, `shortDwells`, `unverifiedReceipts`, `staleReceipts`, `verifiedExternal` and `verifiedNative` must equal `attempts`. Separately, `accepted`, `unchanged`, `ignored` and `retries` must sum to the same total. An external-only batch contributes no native coverage denominator. Stale means the signed preference revision or profile no longer applies. Verification failures include expired and otherwise invalid receipts. Do not infer a specific cause or log the token. A mobile header identifies the reporting client only. Leave other callers grouped as other.
