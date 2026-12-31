# Cumulative OTLP panels

The counter and histogram queries group each series by its hash and start time so process restarts remain independent. For series already active when the window began, the first visible export is the baseline. For new series the baseline is zero, including when there is only one export.

OpenObserve substitutes `$__range_ms` with the panel duration in milliseconds. When running SQL directly, substitute the duration yourself. The latest export across the stream anchors the end of the window. The expression converts the export timestamp from microseconds and the duration from milliseconds to match the nanosecond OTLP start time. For sparse or delayed streams the effective start can precede the requested start by the time since the last export. Use the panels for operational trends, not exact accounting.

### Discovery investigations

Use [the offline replay guide](../../../docs/architecture/recommendation-replay.md) alongside the feed panels. Split `feed.discovery.coverage` by release, mode, content, refresh and expansion before comparing matched, review-input, eligible and delivered counts. Keep absent fields separate. Reconcile `post.views.batch` outcomes by client independently of recommendation events. No new metric labels or production streams are emitted by replay.

The [inventory check](../../../docs/architecture/inventory-reconciliation.md) uses generated observations. Compare live candidate counts only against independent evidence from the same decision window. For World previews, group changes in `asm_world_thumbnails` by outcome and process start. Separate pending review, a withheld verdict, deferred acquisition and fetch failures. Counters include background work. They cannot be used as a count of failed visible images.

Run [the discovery repeat query](../sql/discovery-repeat-bound.sql) against one stable release window. It measures recently served IDs among delivered first-page slots. Each request can replace at most `safe - delivered` repeats while keeping the same page size and candidate pool. Subtract that spare capacity from repeats on **each head**, flooring at zero, then sum. Spare inventory on a different request cannot help. An exhausted nonempty head has no spare rows. Invalid heads are counted separately. An absent cohort gives no evidence. Stop if any count has a nonnumeric representation or invalid heads are present.

This is an optimistic bound. Other constraints can prevent substitution, and a spare candidate may itself be a repeat. A high minimum points to the available pool. A low minimum alone does not show a ranking error. Compare matched, review and safety stages before drawing conclusions. History here records service, not confirmed impressions. Keep refreshes, partial results and continuation measurements distinct.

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

The extended `recommendations.accepted` rows report `impressionAttempts` and `impressionJoins` after batch deduplication. Count `recoveredEvents` separately. These events already existed when the exposure lookup failed. The counters cannot distinguish every database conflict from an insertion. Never equate them with unique impressions. Compare only releases with these fields.

### Network feedback

Use the [receipt checks](../../../docs/architecture/feedback-reconciliation.md) before diagnosing delivery loss. Count unique committed signals separately from attempts and unchanged retries. An ignored impression can have valid attribution without updating a profile. A public count increment is a separate claim.

Group `network.feedback` by deployment window and platform. Compare sums of `signedDecisions` and `verifiedNative` for signed snapshot coverage among verified ASM receipts. Report `signedHead` (slots 0–19), `signedImpressions`, `attempts`, `retries` and `accepted` separately. Attempts include unsupported and expired submissions. The signed counts refer to verified observations including retries, before client mixing. They cannot measure unique views or establish display order. Never join by subtracting another endpoint's counters. Keep an empty denominator unknown.

For the extended event schema, reconcile each batch twice. The sum of `unsupportedEvents`, `shortDwells`, `unverifiedEvents`, `staleEvents`, `verifiedExternal` and `verifiedNative` must equal `attempts`. Separately, `accepted`, `unchanged`, `ignored` and `retries` must sum to the same total. An external-only batch contributes no native coverage denominator. Stale means the signed preference revision or profile no longer applies. On batches with the [verification breakdown](../../../docs/architecture/feedback-reconciliation.md#reconcile-rejected-network-receipts), sum `expiredEvents`, `tooOldEvents`, `audienceMismatches`, `invalidEvents`, `interruptedVerifications` and `unknownVerificationErrors` once and compare with `unverifiedEvents`. Keep older batches separate. Never log the token. A mobile header identifies the reporting client only. Leave other callers grouped as other.

### Diagnose missing clips and previews

Limit [clip analysis](../../../docs/architecture/mastodon.md#trending-video-diagnostics) to a stable version with all eight new fields. On each federated video head, check that `mastodon_visible_videos` equals `mastodon_matched` plus the six counters `clip_engagement_loss`, `clip_label_loss`, `clip_topic_loss`, `clip_preference_loss`, `clip_language_loss` and `clip_age_loss`. Separate refresh requests and the `serving_surface` field. Compare eligible, safe and delivered counts within that cohort. Counts describe slots and can include the same clip across requests.

For `asm_world_thumbnails` errors, group per-process counter increases by `stage`, `cause` and `interactive`. Stages cover the local warmer, pointer, admission, peer wait, preview, download, transform, store, review and byte verification. Causes distinguish the overall deadline from exceptions. Transform failures tagged `invalid_input` or `pixel_limit` can suppress repeat downloads of an unchanged revision for ten minutes. Count a failed cache write as a separate store error. Compare attempts with pending, safe and withheld outcomes before interpreting a drop in errors. Keep older unlabelled errors separate. A deferred acquisition or pending verdict is a separate outcome. No URLs, exception messages or reader identifiers enter these labels.
