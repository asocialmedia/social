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

### Network feedback

Use the [receipt checks](../../../docs/architecture/feedback-reconciliation.md) before diagnosing delivery loss. Count unique committed signals separately from attempts and unchanged retries. An ignored impression can have valid attribution without updating a profile. A public count increment is a separate claim.

Group `network.feedback` by deployment window and platform. Compare sums of `signedDecisions` and `verifiedNative` for signed snapshot coverage among verified ASM receipts. Report `signedHead` (slots 0–19), `signedImpressions`, `attempts`, `retries` and `accepted` separately. Attempts include unsupported and expired submissions. The signed counts refer to verified observations including retries, before client mixing. They cannot measure unique views or establish display order. Never join by subtracting another endpoint's counters. Keep an empty denominator unknown.
