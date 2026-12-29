# Checking feed diversity and media delivery

## Repeatable production checks

Use a test account with one interest and record its selected profile throughout the run. Compare a guest separately. Keep account IDs, terms, media IDs, cookies and request URLs out of logs. Reads can update served history. Never edit a reader's preferences to make a result look better.

1. Request the mixed federated feed with clips enabled, the selected profile and the client locale. Use personalized, trending and latest modes, then personalized with video content. Follow each returned cursor unchanged for three pages. Within each mode count distinct post and author IDs, repeats, sources in the first five and sources across all pages. Split a cold request from subsequent reads. A response cursor alone does not prove the next page has data.
2. Fetch the Home RSS edition separately for each sort and count distinct publishers. Count rendered rows separately from eligible stories. Compare the network sidebar with the guest response. Record partial results and unavailable sources. A displayed topic requires its own evidence.
3. While leaving the first page in place, probe the head twice at the client's refresh interval. Compare IDs with the union seen in that mode. Check the pill and click through separately. Older posts becoming eligible also produce new IDs.
4. Compare OpenObserve events for the same interval. In Protocols use `discovery.mastodon.stages` to separate tag read failures from failed verification batches. In Web use `feed.mastodon.review`, `feed.discovery.coverage` and `feed.topics.coverage`. See the [Mastodon guide](mastodon.md) for candidate stages. Review readiness alone cannot prove a clip matches a reader.
5. For a public video check prefix, interior and suffix ranges against the bytes of the full response. Verify status 206, Content-Range, representation type and exact bytes. Test both preferred and fallback paths. Check decoded playback separately.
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
