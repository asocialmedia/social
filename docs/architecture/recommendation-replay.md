# Recommendation replay

The [social discovery route](../../apps/web/src/app/api/protocols/bluesky/discover/route.ts) serves control by default. Only the [internal page composition](#internal-page-composition) trial can reorder an eligible page. The combined V2 pipeline, alternative retrieval, intent, relative engagement and supply policies remain offline.

Use the [seven-source inventory examples](inventory-reconciliation.md) to compare synthetic authority with candidate metadata before replay. Check [feedback receipts](feedback-reconciliation.md) separately with disposable services. A complete candidate set cannot establish that a reader saw a card or that its feedback arrived.

## Run from the repository root

```sh
bun test scripts/testing/replay/replay-feed.test.ts
bun scripts/testing/replay/replay-feed.ts --seed 7 --policy control --summary
bun scripts/testing/replay/replay-feed.ts --seed 7 --policy mmr --holdout
bun scripts/testing/replay/replay-feed.ts --emit > /tmp/asm-generated-fixture.json
bun scripts/testing/replay/replay-feed.ts --fixture /tmp/asm-generated-fixture.json --policy rrf
bun scripts/testing/replay/replay-semantic.ts
bun scripts/testing/replay/inventory-examples.ts
bun scripts/testing/replay/replay-benchmark.ts
bun scripts/testing/replay/replay-review.ts --holdout
bun scripts/testing/site/feed-route-matrix.ts
```

The supplied generators use invented examples. Keep any private input, item reports and review keys outside source control with owner-only permissions. Only use the temporary path above for generated examples. On Linux with user namespaces enabled prefix a command with `unshare -Urn` to deny network access. Run the vector probe in a separate process since it replaces the local segment. Never run an HTTP audit as a replay. Even a refresh can publish work.

## What is being compared

[Fixture version 1](../../scripts/testing/replay/replay-fixtures.ts) freezes decision time, ordered inputs, synthetic model version, edition, scope, exclusions, prior deliveries, optional visibility and a local consumed-ID cursor. The CLI uses the Bun clock for helpers that read wall time. The tuning and holdout editions have distinct story keys and counter series. The holdout is synthetic and cannot establish out-of-sample reader utility.

[Inventory rows](../../scripts/testing/replay/replay-inventory.ts) separate source identity, actor, story, revision, publication, discovery, verification, expiry and time-separated reactions. Sequence numbers are source-local. A withdrawal wins a tie. A conflicting equal-sequence update invalidates that identity. Stale work cannot fall back to a previous approved version. Unknown, expired, future and mismatched assessments never grant access. The window test rechecks current references and a supplied permission predicate, including during ten simulated minutes without ingestion. It does not measure live outage availability.

Only signed-in, first-level social discovery with generated text and declared languages is replayed. This subset uses the real topic and content predicates, freshness and engagement rules, scheduled ranking with an injected worker failure, local fallback, source diversification, page bounds, spacing and shared client merge with no native rows. Production language inference, remote acquisition, private permissions, opaque provider cursors, Redis jobs, impression submission, media downloads and actual rendering are outside this runner. The local cursor excludes previously selected identities. Replay never grants permission to display a card. Other source kinds exercise inventory fences only.

| Surface | Hard checks or ordering | Offline treatment |
| --- | --- | --- |
| For You | Current public revision, blocks, feedback, explicit settings, language, age, context, promotion and media policy | Compare eligible lists with identical inputs |
| Focused | Keep declared scope and disable semantic expansion | Reject off-topic rows even with a captured vector hit |
| Trending | Maintain verified trend gate | Run control only |
| Latest | Timestamp order with stable input ties | Run control only |
| Following | Relationship and visibility requirements | Outside social discovery |
| Video and Gusts | Format, media and playback eligibility | No playback simulated |
| World and RSS | Verified issue, expiry, syndication and story identity | Separate reader, parser and Redis benchmarks |
| Communities and Lemmy | Membership, moderation and origin rules | Separate directory and signed media tests |

The [matcher probe](../../scripts/testing/replay/replay-semantic.ts) reproduces exact dot products, a moving background floor and a square-root cap. The online encoder truncates at 512 characters and 64 tokens. The matcher checks up to eight interests, at least 32 rows and a process-local 150-second lifetime. A captured semantic match must still join a current Mastodon revision and pass every subsequent gate. No replacement threshold has been calibrated. Check missing anchors, omitted terms, edition changes, approval times and stale revisions before attributing a shortfall to ranking.

## Interpret results

Each occurrence receives one first loss or acceptance. Sum losses plus eligible to recover input count. Review input includes pending and denied rows. A missing assessment is distinct from a denial. Ranking and selection may reduce the eligible set again. A provider absent from a full page differs from an empty page. Head metrics use up to 20 actual positions including unjudged cards. Effective sources is the exponential of Shannon entropy. A missing visible history yields unknown novelty. Rendered, qualified, attributed and judged relevance stay unknown until independently supplied.

The [policy comparisons](../../scripts/testing/replay/replay-policies.ts) are command-line only. The control uses existing weights. The long arm retains durable fixture preferences, the recent arm isolates session evidence and combined includes both. These synthetic weights are illustrative. RRF reorders the shortlist using reciprocal ranks with offset 60 and one vote per evidence type and revision. Ablations report membership at a common budget of up to 50. MMR substitutes an incremental pass for source diversification after local ranking, using normalized rank and maximum story or author redundancy. It retains the local scorer’s existing repetition costs. These are sensitivity checks. None is a learned production setting. The supply estimator discounts repeated stories and decays old work, with unknown outcomes for unattempted actions.

The benchmark times ten warmed repetitions per generated context per policy. Report CPU time and process RSS separately. Percentiles cover the whole replay process per decision including fixture validation and ablations. They cannot be compared directly with API or first-card objectives. The route matrix enumerates file-based routes and leaves timing cells empty for unmeasured scenarios.

## Internal page composition

The [trial](../../apps/web/src/lib/recommendations/discovery-trial.ts) applies only to signed-in, mixed Bluesky and Mastodon For You heads on Home. Keep it off until an independent review of **this bounded variant** passes. It shares the [maximum marginal relevance calculation](../../apps/web/src/lib/recommendations/discovery-composition.ts) with replay. Online it operates after control ranking, source mixing and page selection. It leaves the first item and membership intact. Exact shared link URLs count as copies. Otherwise each source and post ID identifies a story. Repeated authors on one source receive half the copy penalty. The penalty is 0.3 of the normalized rank range. Prompt spacing still runs afterward. No new inventory, cursor data or ranking jobs are created.

1. Freeze the release and decision inputs. Predeclare margins and sample size. Verify parity and shadow comparisons on the same eligible pages, independent blinded grades, safety, latency, exposure joins and rollback. Keep the review record and consent evidence private. Synthetic results alone cannot authorize a trial.
2. Use a separate, approved internal roster of exact viewer IDs in the server-only comma-separated `ASM_DISCOVERY_V2_READERS` setting. Enable only with `ASM_DISCOVERY_V2=internal`. Neither setting enrolls a reader on its own. There is no public percentage or client override.
3. The trusted operator records sign-off in state Redis under `rec:approval:discovery-mmr-v2:<viewer>` with a TTL no longer than the consent window. The strict JSON grant binds `study` to `discovery-mmr-v2`, `viewer`, `profileId`, preference `revision`, `issuedAt` and `expiresAt` in Unix milliseconds (at most 24 hours apart), a private `review` UUID and positive `gradedPairs`. It requires true values for `internal`, `consent`, `safetyPassed`, `qualityPassed`, `performancePassed`, `attributionPassed` and `shadowPassed`. These are attestations. The server does not independently grade evidence or issue grants. Delete the grant immediately on withdrawal.
4. The existing account assignment function uses a study-specific key and a fixed 50/50 split. Inspect `discovery_mmr_v2` on coverage events and the two discovery impression counts on verified feedback. Optional signed receipts bind the arm and final zero-based network position before client mixing. They can be omitted at the token size limit. Count missing joins separately. Repeated submissions can repeat counts.
5. For rollback remove the mode across replicas and revoke grants. A missing or invalid grant, a 25 ms approval timeout, partial input, demotions, related inventory, Focused, Explore, refresh, prefetch, video-only and continuation requests keep control. Check the next ordinary head and aggregate events. Previously delivered items and valid receipts can persist until their existing expiry.

The [route integration suite](../../apps/web/src/app/api/protocols/bluesky/discover/route-policy.integration.test.ts) uses disposable accounts to exercise assignment, consent failures, revocation, arm selection and receipt positions.

## Review and rollout

Run the review command a second time with `--key` in a restricted location. Keep the join separate from the shuffled sheet. Pool the first 20 from each arm and a sample of deeper permitted results per source. Use the overlap marker for independent second judgments. Generated descriptions exercise the workflow only. For a real study obtain consent, hide rank and variant, preserve necessary provenance, and record relevance from 0 to 3, distinctness, new information, immediate usefulness and a negative reason. Report disagreements, unjudged coverage and paired differences by independent context. The primary outcome is the count of distinct previously unseen stories graded at least 2 in the first 20. Missing visibility, missing judgments and unexposed actions cannot be imputed as negatives.

Public view claims and recommendation events have separate semantics. The [view queue](README.md#native-post-views) reconciles counts. A self-view or duplicate may acknowledge a claim without an increment. Home and Gusts share one ASM queue per authenticated session. The [signed queue](../../apps/mobile/src/features/network/lib/network-learning.ts) retains individual network outcomes. Each sends up to 50 events per request and expires retry eligibility after 15 minutes. Changing screens asks for a flush without destroying pending work. Failed sends back off, including after restart. The ASM endpoint confirms a processed batch by an accepted count from zero through the number sent. An incorrect count leaves the batch pending. Signed retries include only unresolved rows.

The [mobile journal](../../apps/mobile/src/features/network/lib/feedback-journal.ts) serializes snapshots separately per endpoint and includes in-flight rows. The device keychain keeps one random key per channel. Cache files hold authenticated ciphertext bound to channel, API origin, viewer and login session. Never copy the files or keys into diagnostics. A changed session cannot open an earlier snapshot. Logout invalidates outstanding writes, clears keys and removes or empties the files. Resume checks timestamps and restores original request and event identifiers. The app can retain 500 waiting ASM rows plus a sending batch and normally 50 waiting signed rows plus a sending batch. Overflow discards oldest work. These caches are best effort. A process kill before the write completes, disk eviction, or a keychain failure can still lose observations. The OS may retain ciphertext until the app next runs. A timeout after server commit can cause a retry. The server remains responsible for deduplication, including the limitations of day and resolved-request buckets. Keep the compatible Web handler installed before upgrading. Reverting to a previous app stops reading these versioned snapshots.

## Web feedback delivery

A logged-in [tracker](../../apps/web/src/components/recommendations/recommendation-tracker.tsx) samples foreground engagement every 250 ms at 60% of the smaller of card and viewport height. This intersection check alone cannot prove attention or exclude every overlay. Network actions require signed receipts and the server checks the authenticated audience, age, profile and revision. ASM events omit those receipts and send an expected viewer. Older clients may omit the viewer. The session always determines the writer.

The browser keeps up to 500 observations per endpoint in memory for at most 15 minutes of retry eligibility. It rechecks collection settings and sends up to 50 rows at a time with a ten-second timeout. A transport failure, 408, 429 or server error retains only that endpoint’s batch with increasing delay. Other errors are terminal. A valid legacy aggregate closes the batch, including ignored rows. Missing or inconsistent success bodies stay pending. A viewer change discards pending work and fences late responses. The [browser journal](../../apps/web/src/lib/recommendations/feedback-journal.ts) checkpoints only passive events, including in-flight rows. Explicit actions remain in memory to avoid replaying an older action after an undo in another tab. Only the network copy may contain a signed receipt. Each live tab locks its own random slot. Startup checks up to 32 slots and takes only released ones. The replacement and removal of recovered slots share one IndexedDB transaction. Expired, future, malformed and currently disallowed events are dropped. Logout and account deletion request a purge and notify open tabs. A different login cannot restore the earlier queue.

IndexedDB holds ciphertext and a non-exportable browser key with the viewer and session bound as authenticated data. This does not protect against malicious same-origin script. No authentication cookie is serialized. Checkpoints are best effort. The queue continues in memory without browser support, on storage failure or if recovery exceeds 1.5 seconds. Close before commit, quota, eviction, lock contention or unsupported storage can still lose events. Expiry limits replay, while physical cleanup of a closed tab waits for a subsequent visit. A rollback to an earlier client leaves these slots unread. Test with generated entries and two independent tabs using `bun test apps/web/src/lib/recommendations/feedback-{delivery,journal}.test.ts`. Never export browser storage or signed receipts.

Web and native clients request ordered outcomes from the [network handler](../../apps/web/src/app/api/network/events/route.ts) with `receiptVersion: 1`. Only `retry` stays queued. An accepted write, unchanged state and ignored input are terminal. A delivery acknowledgement still describes best-effort history. A failed write delays its matching undo in that batch. There is no cross-tab ordering guarantee. Older requests get the original aggregate or a 503 on a write failure. A viewer mismatch returns 409 before learning.

For signed-in [native inventory](../../apps/web/src/lib/recommendations/network-native-feed.ts), the 15-minute receipt binds the post and viewer to the current profile revision, Home or Explore mode, post or Gust, creation or latest edit time and zero-based slot in the v15 snapshot. This is the native order before hydration gaps, cached removals and client mixing. The version identifies the pipeline. It cannot distinguish a remote score from a local fallback. Existing receipts remain valid and the extra evidence is dropped first on overflow. No cursor identifier is shared. A verified impression contributes to aggregate diagnostics only. The signed path neither assigns experiments nor changes the legacy impression key. Repeated attempts can appear more than once.

The [ASM endpoint](../../apps/web/src/app/api/recommendations/events/route.ts) keeps existing impression keys by exposure or UTC day. Other observations with a valid event ID use that ID within the viewer, post and resolved request or a separate unattributed bucket. This protects retries within the same bucket. An attribution outage across retries may change the bucket. Missing IDs, day rollover, accepted counts and signed network effects carry no exactly-once guarantee. No change to public claims, rewards or ranking weights. Deploy server compatibility first and retain it when reverting the browser. Old clients still lack the viewer guard.

## Counter comparison

Run `bun scripts/testing/replay/replay-counter-benchmark.ts` and `bun test scripts/testing/replay/replay-relative.test.ts`. The [reference calculation](../../scripts/testing/replay/replay-relative.ts) uses only the earlier generated edition, at its own cutoff. It excludes withdrawn, restricted, unsupported, unsafe and stale examples and the subject’s item and story. It keeps at most one reference per synthetic story and actor in each source, format and log-age bucket. Age ends at the observation time. Duplicate samples at one time collapse and conflicts abstain. Counter corrections and intervals shorter than a minute have no pace estimate.

The diagnostic reports the observed count and pace against mean log counts and midrank percentiles, with support. Pace uses a one-hour denominator offset. The confidence factor is sample size divided by sample size plus eight. A bounded hyperbolic tangent of each residual can improve or reduce rank by less than one position per signal. These are illustrative sensitivity settings. There is no audience, exposure or author calibration. Missing support contributes zero. Stable ties retain control order. This benchmark reorders only the control’s ranked candidates before page bounds, separately for personalized and Trending. It compares chronology and popularity at the same stage. No Latest changes, new eligibility or production switches. The production diagrams stay unchanged.

## Score the generated review sheet

Run `bun scripts/testing/replay/replay-judgments.ts primary.json second.json` from the root on restricted copies of the generated holdout sheet. The second file is optional. Use integer grades from zero to three, true or false for distinctness, new information and usefulness, and a short reason for grades below two. Leave missing judgments null. Never put account details in reasons. Do not give reviewers the join key. The [scorer](../../scripts/testing/replay/replay-judgments.ts) rejects repeated tokens, changed descriptions, altered context and incomplete grades. It reports only aggregate results per generated persona and the number of differing grades on overlapping reviews.

The top 20 score counts unique fixture story groups with a grade of at least two outside the visible history. Missing history or any unjudged head position leaves it unknown. Only contexts with both scores enter a paired difference. Pooled recall counts relevant items in the head over all relevant items reviewed in that context. nDCG uses exponential gains and the ideal pooled top ten. Both require a completely judged pool with positive denominators. First relevant rank is a position, with no elapsed-time estimate. Fixture story IDs determine grouping, independent of reviewer flags. These hand-authored scenarios cannot supply population uncertainty or lift estimates. An untouched sheet should yield zero scored pairs and null means. No production path or diagram changes.

## Supply and prepared orders

Run these simulation checks from the repository root. They use generated public rows and a frozen clock. A Linux user and network namespace blocks outside access. No production route, scheduler or cache imports these experiments. The serving diagrams describe the unchanged control.

```sh
unshare -Urn bun test scripts/testing/replay/replay-*.test.ts
unshare -Urn bun scripts/testing/replay/replay-supply.ts
unshare -Urn bun scripts/testing/replay/replay-prepared.ts
bun x tsc --project scripts/tsconfig.json
```

The [supply comparison](../../scripts/testing/replay/replay-supply.ts) runs 48 turns with two workers and a ceiling of three synthetic work units per turn. One rotating baseline and one adaptive arm sample the same generated public outcomes. The adaptive arm requires corroboration, a ready route and positive finite cost. It charges failures. At most one pick per origin can enter a turn. Sample and verification histories stay separate. Eligible stories earn credit once per operation, using the first observation time with deterministic route ties. The estimate decays prior work and story evidence over 15 minutes, adds one story over four units as a prior and a small uncertainty bonus. At most one stale or unsupported route has priority as a probe. Compare costs, failures and yield together. Unpaired choices have no observed outcome under a single logged scheduler. Never extrapolate this simulated comparison to an unobserved live route.

The [prepared order](../../scripts/testing/replay/replay-prepared.ts) contains synthetic scope versions, time and unique revision keys. It expires at 15 minutes and never caches permission. Current inventory, expiry, tombstones, exact revision, media approval and a caller-supplied policy gate every slot, including continuation reads. Bind continuations to one order and consume rejected slots. An invalid order or cursor returns no rows. Callers must use fresh authorized retrieval on a miss. The checksum detects fixture damage only. Never accept it as authorization. The local preparation pool coalesces simultaneous work, sheds excess requests, evicts the oldest entry and discards late writes across invalidation. It is outside the serving path.

The outage script samples one synthetic head every ten seconds from zero through ten minutes without new source arrivals. It changes moderation after one minute and blocks an actor after two. It also expires inventory and media, then admits a newly verified story at recovery. Withheld and returned counts are occurrences across correlated requests. Timings cover local order parsing, reconciliation and filtering only. Separate tests cover gaps, mixed revisions, expiry, cursor continuity, eviction and rejected fills. Production permission checks, database response times and real process restarts need independent verification.

## Synthetic assignment and join check

Run `bun run test --integration` with the disposable test runner to include [the A/A check](../../scripts/testing/replay/assignment.integration.test.ts). The suite requires the integration container guard. It compares the real 50% allocator in both traversal orders for 8,192 generated identifiers. Reject any instability or a two-cell equal-share chi-square statistic of at least 10.828 (one degree of freedom, about 0.001 significance). The first 128 synthetic readers receive exactly the same single-post control slate. Check version, source, position and assignment on each receipt. Wrong readers and wrong posts must never resolve. Evict every 32nd receipt and require exactly those four missing joins.

This detects errors in assignment and receipt resolution under controlled loss. It cannot measure client opportunity, production sample balance, missing actions, retention or lift. Actual assignment remains governed by the existing deployment settings and audience controls.

## Combined offline comparison

Run `unshare -Urn bun scripts/testing/replay/replay-shadow.ts` and `unshare -Urn bun test scripts/testing/replay/replay-*.test.ts`. The [comparison](../../scripts/testing/replay/replay-shadow.ts) keeps a separate fixture control, three modes, eight cohorts, a complete parity rerun, four isolated stage changes and a combined arm. The stage switches are off unless supplied to the local runner. They are absent from live serving. There are no new production queues, profile writes or diagram changes.

For You can apply recent intent to the existing synthetic history, fuse ranked lists, adjust for earlier counter observations, then apply story and author similarity before the same page bounds. Prepared continuations consume original slots with a current eligibility check. Latest and Trending must reproduce the control. Each comparison checks matching decisions, the eligible ranked set, fallback, prepared delivery and the unchanged modes. Inspect page fill and story deltas separately. A parity pass on a challenger allows intentional reorderings. Exact replay of the control compares the complete result.

Control finishes first. One process-local slot admits a comparison with a 100 ms cooperative deadline. A concurrent run, cancellation, exhausted budget, incomplete upstream snapshot or changed audience, mode or edition returns control without a proposed page. A running synchronous operation can overrun the budget before the next check. The tool never makes an extra live feed request. Use only generated fixtures with the matching earlier reference edition. This does not measure live shadow overhead. Do not treat more distinct stories as evidence of reader utility.

## Route measurements

Run `unshare -Urn bun scripts/testing/site/feed-route-matrix.ts` to enumerate the two routers, or pass a private JSON file as the first argument to group observations. Use a separate file per release pair, device class and test window. Keep all paths at the router template level. The following is a generated example.

```json
[
  {
    "platform": "web",
    "route": "/world",
    "phase": "before",
    "scenario": "direct",
    "viewer": "guest",
    "cache": "unknown",
    "network": "normal",
    "probe": "document",
    "result": "html",
    "ttfbMs": 170
  },
  {
    "platform": "mobile",
    "route": "/",
    "phase": "after",
    "scenario": "direct",
    "viewer": "signed-in",
    "cache": "warm",
    "network": "normal",
    "probe": "device",
    "result": "content",
    "firstDrawMs": 1310
  }
]
```

The [input schema](../../scripts/testing/site/feed-route-matrix.ts) rejects unrecognized routes, query strings, extra fields and invalid platform or scenario combinations. A missing URI on a Bluesky or Mastodon detail page can produce a streamed not-found page with HTTP 200. Record that as `missing-input` and `not-found`. Keep guest document reads separate from browser navigation and device interactions. Include failed attempts even when no duration is available. Each metric uses only its own observed samples and nearest-rank percentiles. Outcomes include all attempts in the group. Inspect failures separately before interpreting timings. Never infer useful content or interaction time from HTTP success, first draw or a completed automation call. A sampled route can still lack coverage for most cases.

Each phase reports the cases attempted and unmeasured. Separate document-only attempts from browser and device evidence. Use `fallback` when a guard routes to a safe destination because required input is absent. A fallback has no useful-content or interaction time. The `content` group requires a successful destination sample for a direct visit, deep link, return or success fixture. Read the underlying outcomes too, because one successful observation can coexist with failed attempts. A sampled route may still lack a single usable destination measurement.

## Semantic retrieval after policy checks

Run `unshare -Urn bun scripts/testing/replay/replay-retrieval.ts` in a dedicated process. The [diagnostic](../../scripts/testing/replay/replay-retrieval.ts) installs only generated public vectors, edits one revision, then compares the same lexical control with and without matches from the current production matcher. The CLI replaces local segments and uses a frozen clock. It never loads a model. The language case tests declared-language eligibility only.

In 56 orthogonal synthetic examples the result cap is eight. Seven strong examples match, one revision is stale and four are excluded by language, hiding, feedback and suppression. Two additional eligible examples reach the first 20. Raising one more similarity to the same value eliminates every match. In 213 examples, 29 strong vectors yield 15 matches and ten extra eligible items in the single-language case. None of the ten reaches the first 20. Thirty strong vectors yield zero matches. The captured hybrid never broadens Focused or overrides an avoided topic. Another fixture tests peer support with a missing local anchor, repeated examples from the same author, independent authors, a weak match and an expired peer. These counts measure sensitivity to synthetic evidence. They give no estimate of how frequently the situation occurs or which ordering people prefer. Keep live thresholds unchanged pending representative judgments.
