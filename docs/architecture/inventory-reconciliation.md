# Offline inventory reconciliation

Run the synthetic comparison from the repository root. Both commands work inside a Linux network namespace with no external connectivity.

```sh
unshare -Urn bun scripts/testing/replay/inventory-examples.ts
unshare -Urn bun test --isolate scripts/testing/replay/inventory-reconciliation.test.ts
```

The [example](../../scripts/testing/replay/inventory-examples.ts) starts with seven matches. A community withdrawal and an unverified Mastodon revision leave two unexpected entries. Removing the obsolete entries restores consistency. The command fails if these comparisons deviate from the expected pass, fail, pass sequence. It reads no account, database, cache or service data.

## Inputs and authority

The [comparison](../../scripts/testing/replay/inventory-reconciliation.ts) accepts an in-memory version 1 envelope with a decision time, policy key, source events, media reviews and candidate metadata. Times are Unix milliseconds. Each array is limited to 4,096 records. The caller supplies trusted synthetic observations, including the source sequence, revision, verification, scope and expiry. Keep raw inputs out of logs and reports.

At the cutoff, the greatest observed sequence wins per source and object. Native posts, public community posts and video share the same object namespace. A withdrawal wins a tie. Other conflicting observations exclude the object. A failed current revision cannot reveal an older version. The decision requires a current policy and an unexpired verification. Bluesky also has a ten-minute ceiling and publisher snapshots have a one-day ceiling.

- Native examples project explicit moderation, community membership visibility, author and attachment state into the network content policy. A video must be a root Gust with a ready video attachment.
- Bluesky and Mastodon use the shared mixed-post decoder and default external network policy. This fixture limits coverage to standalone public posts. The decoder checks Mastodon attachment paths against the revision.
- Lemmy uses the shared public post adapter. RSS reparses an example feed with the web reader, matches a single story key and uses the shared article identity for distinct story counts.

A review must match the source, object, sequence, revision, policy and ordered media targets. The latest known assessment must follow observation and verification, remain unexpired and explicitly allow the targets. A conflict blocks approval. Missing approval excludes native and social media posts. Lemmy and publisher text can remain eligible with their preview withheld.

## Reading the results

Each expected item has one match or one missing count. Additional matching rows count as duplicates. An older revision or missing approved media counts as stale. A current row claiming a withheld preview counts as unsafe media. Entries without an eligible authority count as unexpected. Only a comparison with zero discrepancies is consistent.

Losses count excluded current objects. Review losses include withheld optional previews and can overlap with exclusions. Readiness age measures publication to the latest required observation, verification or media approval. Nearest-rank percentiles cover eligible items even when their index entries are missing. Actor diversity counts publisher outlets for RSS and groups native authors across surfaces.

This is synthetic contract coverage. It cannot establish live inventory completeness, validate media bytes or authorize display. The candidate comparison checks metadata and a media presence flag. Live source captures, production index readers, serving-time viewer checks and rollout decisions remain separate.
