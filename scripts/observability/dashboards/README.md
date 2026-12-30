# Cumulative OTLP panels

The counter and histogram queries group each series by its hash and start time so process restarts remain independent. For series already active when the window began, the first visible export is the baseline. For new series the baseline is zero, including when there is only one export.

OpenObserve substitutes `$__range_ms` with the panel duration in milliseconds. When running SQL directly, substitute the duration yourself. The latest export across the stream anchors the end of the window. The expression converts the export timestamp from microseconds and the duration from milliseconds to match the nanosecond OTLP start time. For sparse or delayed streams the effective start can precede the requested start by the time since the last export. Use the panels for operational trends, not exact accounting.

### Discovery investigations

Use [the offline replay guide](../../../docs/architecture/recommendation-replay.md) alongside the feed panels. Split `feed.discovery.coverage` by release, mode, content, refresh and expansion before comparing matched, review-input, eligible and delivered counts. Keep absent fields separate. Reconcile `post.views.batch` outcomes by client independently of recommendation events. No new metric labels or production streams are emitted by replay.
