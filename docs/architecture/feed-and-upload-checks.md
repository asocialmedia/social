# Checking feed diversity and media delivery

## Repeatable production checks

Use a test account with one interest and record its selected profile throughout the run. Compare a guest separately. Keep account IDs, terms, media IDs, cookies and request URLs out of logs. Reads can update served history. Never edit a reader's preferences to make a result look better.

1. Request the mixed federated feed with clips enabled, the selected profile and the client locale. Use personalized, trending and latest modes, then personalized with video content. Follow each returned cursor unchanged for three pages. Within each mode count distinct post and author IDs, repeats, sources in the first five and sources across all pages. Split a cold request from subsequent reads. A response cursor alone does not prove the next page has data.
2. Fetch the Home RSS edition separately for each sort and count distinct publishers. Count rendered rows separately from eligible stories. Compare the network sidebar with the guest response. Record partial results and unavailable sources. A displayed topic requires its own evidence.
3. While leaving the first page in place, probe the head twice at the client's refresh interval. Compare IDs with the union seen in that mode. Check the pill and click through separately. Older posts becoming eligible also produce new IDs.
4. Compare OpenObserve events for the same interval. In Protocols use `discovery.mastodon.stages` to separate tag read failures from failed verification batches. In Web use `feed.mastodon.review`, `feed.discovery.coverage` and `feed.topics.coverage`. See the [Mastodon guide](mastodon.md) for candidate stages. Review readiness alone cannot prove a clip matches a reader.
5. For a public video check prefix, interior and suffix ranges against the bytes of the full response. Verify status 206, Content-Range, representation type and exact bytes. Test both preferred and fallback paths. Check decoded playback separately. Run `bun scripts/check-public-playlist.ts "$PUBLIC_MASTER_URL" "$PREVIOUS_ETAG"` after the upgrade. The second argument is optional. Include the quotes around the validator in its value. The probe checks a content hash on a fresh response and an empty 304 on the next request.
6. With explicit authorization, initiate a disposable comment draft, upload a synthetic file directly, finalize it and poll until ready. Measure time to preview separately from time to ready. Compare upload.initiate and upload.finalize server timings with wall time. Always discard every allocated draft and verify its deleted status, including after errors. Avoid publishing a test comment.

## December 2026 observations

Two consecutive three-page runs after the scheduler update returned the following results for a single-interest profile. Timing is client wall time for the first page of each warm run. These are small samples. The table excludes native posts and RSS, which arrive independently.

| Mode     | Bluesky | Mastodon | Repeats within mode | First page |
| -------- | ------: | -------: | ------------------: | ---------: |
| For You  |      60 |        1 |                   0 | 402–659 ms |
| Trending |      60 |        0 |                   0 | 396–400 ms |
| Latest   |      60 |        1 |                   0 | 350–393 ms |
| Gusts    |      52 |        0 |                   0 | 379–520 ms |

The signed-in network sidebar returned nine Bluesky topics, one Mastodon topic and one RSS topic. A warm guest request returned ten from each. A separate cold guest response omitted RSS. A fresh Web instance took about 2.6 seconds for the first personalized page. The focused Home RSS responses contained ten Mixed, four Trending and ten Latest candidates from two publishers. These measurements show persistent source scarcity even when pagination works.

The last four of twelve disposable uploads reached ready in 2.15 seconds for a 104 KB JPEG, 1.74 seconds for a 229 KB GIF, 4.60 seconds for a 3.46 MB JPEG and 2.92 seconds for a 3.19 MB GIF. The large JPEG spent 1.62 seconds in transfer and another 2.32 seconds between finalization and observed readiness. File contents and sizes varied across runs. The tests establish successful delivery and cleanup. They do not establish a consistent improvement in end-to-end time.

## December 29 follow-up

Three-page checks on the same single-interest profile used the same locale, source switches and edition before and after the change. During the final check all three modes returned 60 Bluesky posts. Latest and Trending each added one Mastodon post. For You added three. No mode repeated an ID across its pages. The preceding run had no Mastodon result on Latest, so the extra supply remains intermittent. One supplemental post can still be older than the oldest visible Latest row and must wait for a continuation.

| Home RSS measurement                       | Before | Final check |
| ------------------------------------------ | -----: | ----------: |
| Latest and Mixed matching stories per sort |     77 |         138 |
| Latest publishers in 30 stories            |      2 |           3 |
| Mixed publishers in 30 stories             |      2 |           4 |
| Trending stories                           |      2 |           5 |
| Trending publishers                        |      2 |           4 |

Six publishers had relevant stories in the sampled edition. The full inventory had 33 of 34 publishers. One returned HTML instead of a feed. The browser showed five pending posts on Latest and eight on Trending. Accepting the Trending update changed the first post and cleared the indicator. A later check showed one new post. The delayed engagement check at twenty minutes was tested with a controlled clock. This sample is too short to measure its production effect.

First-page browser times in the final run ranged from 1.66 to 2.08 seconds, up from 0.44 to 0.67 seconds in the initial run. The final responses reported 240–260 ms of server time. Much of the elapsed time followed the first byte. Do not infer a latency improvement from local benchmarks. With 2,000 local inventory entries the warm p95 was under 4 ms for both unchanged and incremental reads. The local 12,000-story directory benchmark uses synthetic stories and a separate Redis instance.

For view recovery, send two observations each from 100 disposable readers against one local post starting at one. With 20 concurrent requests, the count reached 101 and stayed there after another 100 replays. In a second test, stop the writer and restart PostgreSQL with its original data and Redis with an empty cache. The first reader's replay returned one and the next reader raised it to two. The production check saw only self-views and repeat readers. Check `post.views.batch` for a positive `incremented` value from a genuine first reader before claiming a live increment.

## Public retrieval and exploration checks

Run [the public retrieval benchmark](../../apps/web/scripts/benchmark-public-discovery.ts) from the web workspace with the model files present. Pass a JSON array of public headline and tag-list pairs in edition order. Keep the same input for every variant. The benchmark hides editorial tags from the encoder and uses them as proxy judgments for the most frequent labels. This measures title retrieval alone. The production feed can also use publisher metadata.

In a December 29 sample of 959 headlines and 20 labels, literal matching found 30 labeled pairs. The local model selected 55 additional pairs, of which 17 had a matching label. That gave 47 confirmed pairs out of 814 available. Many labels describe formats or platforms that rarely appear in titles. Missing tags leave the other 38 candidates unconfirmed. This is a small offline test with no human relevance judgments. Encoding took 3.46 seconds cold and 1 ms with cached vectors.

In the isolated 12,000-story World directory test, warm head p95 was 19.4 ms for Mixed, 7.0 ms for Latest and 232.7 ms for Trending. The test used local PostgreSQL and Redis while other checks were running. It excludes browser delivery.

### Live recovery

A visible community page submitted a three-post batch that timed out at ten seconds. The same tab retried 1.5 seconds later, received HTTP 200 in 691 ms and emptied its pending queue. OpenObserve recorded two duplicates and a self-view on both attempts. Earlier local checks established the first-reader increment and restart behavior. The live retry only establishes recovery and deduplication.

### Public supply and delivery

The public index averaged 185 Mastodon candidates and 139.5 reviewed documents per refresh in 15 observations between 11:24 and 11:31 UTC. After the coordinator discovered three corroborated origins, eight observations between 11:37:10 and 11:41 averaged 203.1 candidates and 163.5 reviewed documents. Pending classification averaged 34.9 and 25.3 respectively. Each observation includes previously seen posts. These counts measure the working set. Timing, publisher activity and classification progress could also affect the comparison.

In the first eight refreshes across three new origins, 26 of 58 optional sampling reads failed. All verification requests succeeded. The three origins supplied 17 distinct authors in an early snapshot. To reproduce, group the sampling and verification counters by origin class and compare them with Web review and semantic index sizes in the same interval.

A separate eligibility check fetched up to forty public local rows from each of five seeds for one subject. Of 200 rows, 107 exceeded seven days, 80 lacked one or both author permissions, three were bots and two failed media checks. Eight passed normalization before review, language, ranking and viewer filtering. This was a point-in-time diagnostic outside the scheduler. The scheduler never sends a reader's preferences upstream.

Across three runs immediately before adding origins and three after, the same single-interest profile returned the following counts per three-page run. Each mode returned 60 Bluesky posts with no repeated social IDs within a run.

| Mode | Mastodon before | Mastodon after | Median first page before | Median first page after |
| --- | --: | --: | --: | --: |
| For You | 1 | 0 | 982 ms | 1,002 ms |
| Latest | 0 | 0 | 571 ms | 619 ms |
| Trending | 1 | 0 | 789 ms | 894 ms |

The signed-in browser showed 17 pending posts on Latest and three on Trending. Accepting each cleared the indicator. The first matching post link did not change in either check. In two successive Trending checks the three-page ID set was identical. Do not equate the badge with newly published posts or assume that every acceptance changed the first item.

For RSS, the single-interest edition grew from 139 to 140 matching stories in Latest and Mixed. Across the full 140, six outlets contributed and one supplied 98. Mixed showed four or five publishers in the first thirty rows across both sets of runs. The control before publisher rebalancing had three. Latest retained three, while Trending had five stories from four outlets. The public directory had 33 active publishers out of 34 configured. One returned HTML from the production network. The counts do not establish sustained reader benefit or a reduction in Bluesky dominance.

### Adaptive depth check

After the depth change, four of the five seeds requested deeper tag pages during the first complete rotation. The seed requests included six depth hints. Additional origins received none. An older reader can still return twenty rows. OpenObserve showed 207 candidates at the time of the signed-in check. One matched on the personalized head and none qualified for delivery. Latest and Trending had no matches. Three pages in each mode returned 60 Bluesky posts with zero repeated IDs and no Mastodon posts. The separate RSS edition had 141 stories in Mixed and Latest, with five and three outlets in the first thirty respectively. Trending had six stories from four outlets.

Check the rendered articles by their post IDs, since outbound links may stay fixed while the feed changes. In the final browser check, accepting two pending posts on Trending and six on Latest changed the first visible article and cleared both alerts. The number of mounted articles can also change as the browser fills the viewport. The alerts are independent of the number of new Mastodon matches.

### Partial public view acknowledgements

Run `cd apps/mobile && bun test src/features/feed/lib/{feed-api,view-batcher}.test.ts` from the repository root. Exercise zero counts, explicit unavailability, partial responses and account or API changes during retry. Reopen with the same viewer and origin within 15 minutes. Only unresolved rows should return. A successful public view claim says nothing about delivery to the separate recommendation events endpoint.

### Local recommendation comparisons

Use [offline recommendation replay](recommendation-replay.md) for first-loss accounting and paired synthetic comparisons. For the isolated World directory benchmark set `ASM_WORLD_BENCH=1` in the integration runner. Keep cold reads, continuation pages, prepared hits and actual client visibility separate.

### Web feedback retries

Run `bun test apps/web/src/lib/recommendations/feedback-delivery.test.ts` and include `apps/web/src/app/api/recommendations/events/route.integration.test.ts` in the disposable integration suite. Lose one endpoint reply, throttle the other, switch accounts mid-flight, revoke collection and expire the batch. Check that no successful endpoint is called twice and concurrent retries of the same unattributed dwell create one row. Verify legacy submissions separately. Compare [join coverage](../../scripts/observability/dashboards/README.md#recommendation-joins) with public view outcomes only as separate populations.

### Native feedback retries

Use the [mobile queue tests](../../apps/mobile/README.md#recommendation-delivery) with the viewer mismatch integration test above. A delayed submission must retain its viewer and event ID. Recheck the final drain on screen teardown, timeout after commit, denied identity and restart loss separately from the public view queue. Reverting the APK leaves the server compatible with older submissions.

### Signed feedback outcomes

Run the network preferences and events integration suite with the native social and focused feed fixtures. Verify a mismatched reader produces 409 and a mixed batch preserves receipt order. When the disposable signal hash has an invalid type, both the write and its undo must remain pending. A signed impression alone must leave the interest signal count unchanged. Check aggregate signed coverage separately from native request IDs.

### World Trending work per request

Run `bun test --env-file=.env.test apps/web/src/lib/world/ranking.test.ts` and enable `ASM_WORLD_BENCH=1` in the disposable integration suite. The reference test compares the full article scoring and coverage path with the shorter edition pass, including identical timestamps, repeated headlines and URLs, rejected votes, partial verification and withdrawal. Require identical keys and scores. The 12,000-story timing fixture uses one cold and twelve warm reads per sort, each followed by a continuation. Compare both halves, retain the raw samples when profiling and report local CPU measurements separately from live API latency.

### Ranking restart drill

On Linux with unprivileged user and network namespaces, Python 3, iproute2, redis-server and redis-cli, run the following from the repository root.

```sh
cargo build --release --locked -p asm-scheduler -p asm-recsys
bash scripts/testing/operations/ranking-restart.sh
```

The [drill](../../scripts/testing/operations/ranking-restart.sh) starts an isolated Redis process, two schedulers and one worker on loopback. Only generated numeric rows and temporary credentials enter that network. It stops the ranker and checks that the scheduler returns the control permutation for a new live request while preparation reports 503. It restarts the ranker, pauses it during a separate preparation and stops the scheduler holding that lease. The other scheduler must respect the lease, serve fresh live work and recover preparation after expiry. Both schedulers then handle a burst of matching requests. The timings include polling and local process startup. They do not measure production availability or HTTP router failover.

### Publisher recovery

Run `bun test --env-file=.env.test apps/web/src/lib/world/feed.test.ts` for malformed cache entries, lost leases, delayed publication and the 24-hour serving limit. The [outage test](../../apps/web/src/lib/world/publisher-outage.integration.test.ts) also needs a disposable, empty Redis instance on IPv4 loopback. Use the test environment with REDIS_URL pointing to that instance. The tests write synthetic editions under normal reader keys. Never use a shared cache.

```sh
ASM_TEST_CONTAINERS=1 ASM_WORLD_OUTAGE=1 bun test --env-file=.env.test --isolate --parallel=1 apps/web/src/lib/world/publisher-outage.integration.test.ts
```

The opt-in run simulates a publisher returning 503 for ten wall-clock minutes. It samples 60 Latest pages, replaces the reader during the outage and checks item identity, original verification time, fill, uniqueness and recovery. A separate test evicts a section result and corrupts its replacement. Six cold readers must share one new request per incident and release the lease. The timings cover the reader and local page construction. One generated publisher and correlated samples cannot establish a fleet-wide availability target.

### Delayed thumbnail decisions

Run `apps/web/src/lib/world/thumbnails.integration.test.ts` in the disposable integration suite. The test expires the safe verdict for an existing image while keeping the bytes. Six simultaneous requests wait for a delayed explicit verdict and must all return empty. A later safe decision releases the same bytes without another download. A changed byte digest still blocks the image. The test supplies the verdicts in Redis and does not measure classifier accuracy or provider latency.

### World preview status

Run the World thumbnail integration test with disposable Redis and the safety queue. Check that a pending or expired verdict leaves the preview unknown, a denied verdict hides it and only a current safe verdict marks it ready. Repeat a story in one page, vary its text and tamper with the bytes. Verify ordering, a single acquisition and no unsafe response. Compare successful and withheld image requests by sort alongside page latency. A withheld image alone does not establish whether a publisher failed or review is pending.

### First visible Home card

During a cold navigation, pause the entrance animation at its first frame and inspect the first populated article. Its text and controls must remain legible even if the compositor has not advanced the animation. Resume and repeat with reduced motion. A populated DOM node by itself does not establish visible content. Check native, external and World cards separately and keep skeletons out of useful-content timings.

For a mixed feed, inspect the first two groups and a later one before and after prepending new items. The leading groups retain layout, paint and style containment with normal content visibility. Later rows keep automatic content visibility. Check the first in-viewport article with `checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true })`, rendered text, bounds and usable controls. Record timeouts alongside passing runs. Test both a deep scroll restoration and a cold head load. Do not conflate a hidden loading shell with a skipped row.

Check complete and unsolicited partial image responses both directly and after a redirect. Web rejects an HTTP 206 image from a full fetch before decoding or returning its bytes. For image retries, supply unsupported bytes, a corrupt header and an image over the pixel limit. Verify that a second worker cannot overwrite a published pointer with a missing marker. Recheck the unchanged revision after the short lock expires and a changed revision immediately. Simulate a timeout separately and confirm it can retry.

### World Trending policy reads

Use disposable PostgreSQL and Redis. Set `ASM_WORLD_BENCH=1` for the World pages integration suite. Run the thumbnail and promotion policy integration tests in the same environment. Compare the first page and continuation under a fixed clock with 12,000 generated stories. Verify page order, a newly withheld story and its return after clearing the decision. Record cold and warm latency separately. Redis command counts measure work dispatched, not network round trips. Exercise slot conflicts, campaign dismissals, a changed publisher revision and a concurrent image warm-up with a delayed unsafe verdict. No interactive request may receive those bytes.
