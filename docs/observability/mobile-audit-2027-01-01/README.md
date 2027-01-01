# Asocialmedia Android performance and UI audit

[Latest Android retest](continuity.md) covers duplicate arrivals, the composer overlap, RSS dividers, live pill blur and placement after a pull.

[Implementation and physical retest](implementation.md) covers the subsequent changes, the revised manual arrival behavior and remaining release checks. The original results and checklist below describe the baseline.

1 January 2027 · physical realme RMX5030 · Android 16 · installed 0.6.91 (1000820) · signed-in · light theme

**Fix the return-to-top path and the opening order first.** Both failed on this phone. The same October post led all four fresh-process launches. The new-post pill could exist behind the editor before it became visible. A deep return could then leave an empty reading area for over two seconds in total. Navigation and drawer stalls are independently measurable. The same issue can be missed by a test that checks only the final screen.

This is a diagnosis and implementation handoff. No application code, server behavior, ranking, deployment or account settings were changed by the audit. Sample IDs link the observations below to the evidence files and the full run ledger near the end. Use the final checklist as release criteria. The timing goals there are proposed targets, separate from the measured results.

[Launch timeline](#recorded-launch-and-new-post-timeline) · [Home](#home-investigation) · [Scroll reproductions](#what-the-recordings-distinguish) · [Explore replay](#matched-android-recording-and-control) · [Navigation and memory](#navigation-drawers-and-memory) · [Route coverage](#route-and-section-coverage) · [All samples](#complete-device-ledger) · [Final checklist](#final-checklist)

## Triage

| Priority | Symptom and evidence | First change to evaluate | Primary guardrail |
| --- | --- | --- | --- |
| P0 | Z07 and Z13 each had eight empty intervals during a long return. The longest individual interval was 717 ms. | Prepare the destination and bound the travel. Verify actual rendered coverage while in motion. | Do not turn a white gap into a jump, duplicate row or false impression. |
| P0 | B01–B03 and Z01 repeated the same 62-day-old lead. B03 later exposed 12 pending before any gesture. | Give untouched launches a consistent mixed opening regardless of response order. Separate initial admission from future polling. | A person already reading retains their card and offset. |
| P0 | Z02–Z03 and Z13 show delayed reveal. Even one queued row took about 4.52 s from pill removal to settled top at depth. | Keep the action visible above the composer, acknowledge immediately and separate admission from full-distance scrolling. | Correct source count, no loss of pending rows on abort or tail overlap. |
| P0 | N08, V04 and V16 show extreme stalls on Home return. One late HWUI log reported 946 ms. | Measure route teardown, Home reactivation and render submission in the same trace. | Back, drafts, scroll position, selected tab and active player stay correct. |
| P0 | Explore reverse gesture flickers in the supplied clip and the dense realme replay. | Fix the scroll parent in place, separate overlay motion and gate visibility decisions by gesture ownership. | Hold, fling interruption, horizontal rail and pull still work. |
| P1 | D01/D07/D09 had 90.2% janky frames pooled versus 29.1% for profile. W01 and L02 were also poor. | Stage right drawer shell, content and motion independently. Compare first open and repeats. | Do not retain every heavy drawer at startup. |
| P1 | F02 missed 220/253 deadlines. Forward scrolling hit visible skeletons and missing images. | Separate row fill, tail supply and image failure. Trace each from request to pixels. | No extra autoplay, aggressive cache growth or accidental media disclosure. |
| P1 | B04 pull changed the leading story but left the original pair and count visible. | Show the intended action and its completion. Exercise top crossing, short reveal, newest and true refresh separately. | One decision per gesture under JS pressure. |
| P1 | L09 reached 2,270,841 KB total PSS. Earlier and later samples changed materially with route depth. | Test memory after repeating a bounded navigation loop and returning to idle. | Establish retained owners before declaring a leak. |
| P2 | Messages singular accessibility label, possible hidden focus targets, repeated skeletons and status-bar overlap. | Fix labels and validate active-plane focus, insets, keyboard and accessibility. | Test both themes and increased text size. |

P0 blocks an ordinary reading or navigation task. P1 measurably degrades it or increases the chance of another stall. P2 covers more localized defects and checks that still need confirmation. Priority expresses user impact, not certainty about the proposed cause.

## Evidence and measurement protocol

- [Per-action Android counters](windows.csv) cover **141 samples**. There are 137 action windows, one idle reference and three overlapping cumulative launch observations. [Frame stage timings](frames.csv) contain **9,062 retained records**. [Sanitized log events](events.csv) contain 167 rows. [Viewport measurements](viewport.csv) cover 3,185 captured frames. [Explore underline positions](explore.csv) cover 2,677 frames including the supplied recording. The CSVs contain no post bodies, handles, messages, access tokens, device serial or request URLs.
- The phone reported MT6897, physical 1272 × 2800, 560 dpi with a 476 dpi override, portrait. Package flags omitted DEBUGGABLE. Compile target 36, minimum 32. The workspace version string matched. No binary-to-source revision match was established. The phone was awake on USB, showed Wi-Fi, and had an existing signed-in process. Thermal status was 0 on the spot checks. Battery temperature readings were 30.6, 33.3 and 34.9 °C. No network shaping, cache clearing, reinstall or refresh-rate override was applied.
- All navigation used the phone-bound T3 controller. The built-in recording command repeatedly failed with “Android screenrecord did not begin producing frames” on this device. Both output locations were attempted by the tool. The cause of that failure remains unknown. With approval, separate local scrcpy captures used no audio, no input control, maximum 1,280 px, 6 Mbps and a 60 fps cap. Actual video was 580 × 1280 with variable presentation timestamps. The Device panel was also active. The recordings add load. Compare Z runs primarily to other recorded runs. Live account video and raw trees are excluded from this report. Use the numeric traces to recompute gap durations, frame counts, drawer comparisons and underline movements. Post dates, occlusion, layout details and the distinction between skeletons and missing images also relied on direct inspection. Rechecking those observations requires a new walkthrough.
- Time of day is UTC on the phone. For ordinary runs I read the time, reset **only** the package graphics counters with `dumpsys gfxinfo`, delivered the action, allowed about 1.25 s after the controller returned, captured `gfxinfo … framestats`, read time again and sampled `dumpsys meminfo`. The latter and the follow-up accessibility tree are generally outside the frame window. Explicit cumulative B windows include snapshot activity. The controller sometimes reported tree p95 over seven seconds. It would be incorrect to label this app navigation latency. The scripts do not time a physical fingertip. The action envelope includes tooling overhead. Some slow frames finished after the graphics sample. Check the event and video files as well.
- Frame totals, jank and histogram percentiles use the **first, package-level** block. Window-specific blocks are not added. Jank is Android's current deadline classification. The device also exposed legacy counts that were often 100%. Those were excluded. Frame intervals clustered around 8.33 and 16.65 ms and can change during a gesture. Neither a fixed 16 ms cutoff nor dividing frame counts by the observation time gives a reliable FPS value. Sparse windows and a single long frame can dominate a percentile. Hardware counters may exclude independently composited video surfaces.
- In `windows.csv`, span is uptime minus stats-since in ms. Vsync, input, UI, upload and draw are Android's missed-vsync, high-input-latency, slow-UI-thread, slow-bitmap-upload and slow-draw-command counts. These are overlapping counters and can exceed the frame denominator. GPU p95 is a separate histogram. Process memory is reported in Android KB. Divide by 1,024 for the MiB values below. PSS includes shared attribution and swap accounting. RSS, graphics and swap are **not additive**. PIDs separate process generations.
- `frames.csv` keeps completed flag-zero records whose intended vsync fell inside the stats interval. Every stage except the index, interval and time from reset is a millisecond offset from intended vsync. Multiple windows can contribute. The ring is bounded. It may contain fewer or more records than the package histogram and the “tail max” is only the largest retained sample. The histogram buckets, frame durations and HWUI log durations need not be identical. In cumulative B windows some early samples can repeat. Do not sum cumulative and early results.
- `events.csv` preserves relevant process creation, Android launch, skipped frames, long HWUI frames and image status codes. Continuous filtered collection began partway through, including available log backlog from 07:14:48. It is incomplete for earlier runs. Launch and process entries came from the Android events buffer. No matching crash or ANR was seen in the inspected events. This does not rule out hangs.
- Clip-relative seconds in `viewport.csv` and `explore.csv` are independent of the UTC clock. The final frame has no following timestamp and is assigned zero duration. Coordinate regions and thresholds below are analysis choices. The original recording was reviewed separately. Gaps in encoded frames and Android frame deadlines are different measurements.
- Normal browsing can change recommendation history, view counts and locally remembered tabs. The run ended on Home → For you with the original session. No messages, follows, shares, posts, uploads, support tickets, account edits or deletions were submitted. Private threads and routes that automatically mark notifications read were left for a disposable account. The device work establishes a baseline for this build and account on one Android phone, not a population estimate.

## Recorded launch and new-post timeline

| Recording | Measured visual sequence | Interpretation |
| --- | --- | --- |
| launch · Z01 | Launcher transition begins about 2.366 s. Full dark splash about 2.488. Light Home shell and skeleton 3.734. Row text by 5.753. Blurred lead art resolves around 7.672. | About 3.39 s from the visible launch transition to a populated old lead, including roughly 2.02 s of Home skeleton. Another 1.92 s to resolved media. Android logged 1,182 ms to activity display. Full-clip time includes relaunch setup. |
| tap · Z02/Z03 | Before scroll there were 13 pending in the tree and no visible floating action. The pill moves into view about 2.008 s after clip start. It remains on screen until 11.171. Movement resumes at about 11.311. The editor and new top settle by 12.294. | About **1.12 s from visible acknowledgement to settled top** after a small scroll. The lead changed from October to a post marked 3m. Time spent waiting for the test controller to inspect the tree before pressing is excluded. |
| return · Z07 | Readable at 2.235 s, first near-blank 2.543, last gap ends 5.503 and top visible by 5.87. | Selected Home can blank an already-loaded feed without a new-post press. |
| deep · F06/Z13 | Seventeen up-flings followed by a single pending post. The pill disappears at 3.458 s. First gap 4.332. Last gap ends 7.545. Full editor and destination stabilize around 7.978. | About **4.52 s from pill removal to settled top**. Eight gaps, 84 of 390 frames, 2.232 s total. Longest 717 ms. A 32m ranked item landed above the previous 7m lead. “New” may mean unseen. |

The deep clip's intervals were 4.332–4.350, 4.433–5.112, 5.312–5.579, 5.662–5.846, 6.062–6.162, 6.278–6.480, 6.562–6.628 and 6.828–7.545 s. In 53 frames the sampled area was exactly uniform, totaling 1.199 s. The immediate post-action tree still reported content above the first visible row. A later tree contained the new lead. Z13's short counter window reported p95 24 ms and ended before two later warnings of 31 and 45 skipped frames. **A short smooth-looking histogram can miss most of the failed action.**

For the visual traces, the pill band spans x=49…92, y=38…49 on the downsampled 145 × 320 frame. I checked the fraction below gray 110 alongside visual review. Other diagnostic bands use gray 222 and the full width, y=110…189 for middle, 204…286 for lower and 60…95 for the editor area. The latter is meaningful only at the top. The timings describe what was visible and cannot identify the exact tap-down instant or API completion.

## Cold opening • three identical stale heads

The signed-in For you feed opened with the same two posts in the same order **in all six early observations**. The first was dated 31 October 2026 and the second 25 December 2026, respectively 62 and 7 calendar days behind the device date. The first screen was already usable enough to expose author, post, options and media controls. The initial pair survived across three **different PIDs**. Each run restarted the process without clearing application files, cookies, the OS page cache or server delivery state.

| Run | Process start UTC | Activity displayed UTC | Android launch time | First tree capture UTC | Later tree capture UTC | Cumulative jank |
| --- | --- | --- | --: | --- | --- | --- |
| B01 | 07:15:34.295 | 07:15:35.631 | 1,393 ms | 39.033–39.531 | 42.580–46.147 | 86/374 in 10.34 s |
| B02 | 07:15:47.759 | 07:15:48.779 | 1,100 ms | 52.489–53.082 | 56.120–59.973 | 90/353 in 10.22 s |
| B03 | 07:16:01.447 | 07:16:02.496 | 1,053 ms | 06.028–10.348 | 13.398–17.515 | 129/447 in 14.04 s |

Tree times are seconds within the corresponding UTC minute. Android launch times are the logged final field of `wm_activity_launch_time`. Median 1,100 ms, range 1,053–1,393 ms. The launch timer and the process start event have different origins. Neither timer measures the first current post. The tree is sampled during a capture interval. No sub-frame timestamp should be inferred. Repeated launches share caches and the service may remember earlier exposures.

**Third-run continuation, with no intervening tab change.**

1. B03a and B03b had no new-post node. A further hands-off capture before 07:16:27.365 had **12 pending**, still behind the same old pair. This places discovery of the state within about 26 seconds of process start, without timing the exact arrival. Scrolling was unnecessary for the node to exist.
2. B04 pulled down 1,200 physical pixels over 820 ms from the top. A story appeared above the original pair, the list reported content above, and the 12-post action remained. There were 68 janky frames out of 128, a 499.4 ms completed-frame sample and a 57-frame Choreographer skip warning at 07:16:30.142. A retained unread notice and queued arrivals are both possible here. This is a visible failure to get to the newest content in one obvious step. A network request failure cannot be inferred.
3. B05 moved up 540 px over 520 ms. The original pair was still visible and the count was 13. B06 tapped the pill at (636,388). The next tree had **two different lead posts, both marked “just now”**, and no pill. B06 recorded 40/80 janky, p95 36 ms, p99 300 ms. One frame took 317.21 ms from intended vsync. This is a real slow frame in the tap window, not the full tap-to-content interval. Compare the earlier warm H01/H02 and deep F04 sequences.
4. Recheck on another account, with a genuinely cold disk, on a slow connection, and after a long idle return. Keep the existing phone's data intact. A repeated lead can be both eligible for ranking and a poor first-screen choice.

### A second mechanism that can defeat the freshness sort

**Reproduced using the actual workspace functions with synthetic rows.** This independent test explains why changing only the preview timeout, polling or server sort can leave the bug intact.

- `apps/mobile/src/features/feed/components/feed-list.tsx:1188–1278` calculates a fresh list and separately maintains stable order. This happens before the early return that paints the opening skeleton at lines 1960–1987. An ordering decision may be committed before the reader sees any card.
- `features/feed/lib/mixed-feed-rows.ts:32–80` groups native threads. `packages/protocols/src/discovery.ts:476–552` mixes the streams. In non-Latest mode with both streams present it promotes up to eight recent groups within the first twenty using a 48-hour boundary. With just one stream it returns that stream. Check thread group time separately from the visible parent date.
- `packages/protocols/src/feed-coordinator.ts:44–83` keeps known rows first. A source contributes explicit prepends when it contains a known ID **after** new IDs. If the remote source is entirely new to the committed list its first known index is −1. Those rows are treated as tail rows. This is reasonable for an engaged reader. During an untouched opening it can defeat the fresh ordering.

The probe used `mixFeedItems` with `source="all"`, `latest=false`, two standalone local rows A and B dated as above, and 18 unique Bluesky rows R0…R17 aged one through eighteen minutes. It passed the mixed output and source-prefixed ID arrays into `reconcileFeedOrder` with the kind selector. All three runs received the **same** incoming head R0 R1 R2 R3 R4.

| Previously committed | Resulting first five |
| -------------------- | -------------------- |
| Nothing              | R0 R1 R2 R3 R4       |
| A B only             | **A B** R0 R1 R2     |
| R0…R17 only          | R0 R1 R2 R3 R4       |

The probe proves order dependence. The device build did not expose the previous React state, so this remains a candidate explanation for the exact phone sequence. Add a test with delayed sources in both orders and a second mode with real interaction between results. Use a provisional opening order until the opening decision is settled. Avoid using the tail-preservation branch for a first supply from an absent source in an untouched opening. Preserve ordinary tail anchoring. Do not globally sort ranked feeds or suppress native posts to hide this race.

### Server cross-check and a misleading speed metric

Read-only OpenObserve query on `asm_web_logs` for 07:04:00–07:16:30 UTC, filtered to `event = 'feed.authority.delivered'` and `client = 'mobile'`. Only time, mode, source totals, longest run and reported duration were selected. These events are **service-wide**, with no session join. Their timing and counts are corroborating context, not proof they came from this phone.

| UTC | Mode | ASM / Bluesky / Mastodon | Longest source streak | Reported ms |
| --- | --- | --- | --: | --: |
| 07:13:49.492 | Latest | 0 / 20 / 0 | 20 | 60,000 |
| 07:15:38.985 | Personalized | 2 / 18 / 0 | 18 | 0 |
| 07:15:54.016 | Personalized | 2 / 18 / 0 | 18 | 0 |
| 07:16:08.007 | Personalized | 2 / 18 / 0 | 18 | 0 |

The two native rows and 18 remote rows are consistent with the synthetic fixture. Counts do not identify their dates or positions. In the narrower 07:15:30–07:16:58 window the service logged 18 authority-served, eight discovery-coverage, four refresh-completed and three authority-delivered events. An individual served event does not prove the app drew a current row.

`feed-list.tsx:1580–1642` can initialize the start and first-row timestamp in the same effect, even while waiting to display. The clock can also start on an inactive neighbor and is capped at 60,000 ms. A report is sent once after pending sources settle for eligible mixed feeds. `apps/web/src/lib/recommendations/feed-authority.ts:151–173` records the submitted duration. **Neither 0 nor 60,000 here measures cold-launch speed.** Keep this metric for mix inspection. Add first focus, first painted eligible card, first live-generation card, first stable head and last stale-frame times, plus a flag for a rendered preview. Record enough to distinguish the two mechanisms above.

## Home investigation

### H-A • Fresh content can lose to the opening preview • P0

**Evidence from the phone.** A process was already present on the first open. The first tree had a video lead marked 11m and a two-post action. The visible screen showed the inline editor, that same lead and no visible pill. H01 moved 415 physical pixels up over 380 ms. The tree still had the same lead and two-post action. A later sample showed three pending while the lead remained. H02 pressed that action at (636,388). The later tree had returned to the top, removed the action and showed a different lead marked “just now”. Ages are UI labels. A ranked lead may legitimately be older. This sequence establishes pending content and an exposure problem, without proving when the server first had the items or that every pending item was newer.

**Walk the opening decision in this order.** Paths below are relative to `apps/mobile/src` unless marked otherwise.

1. `lib/lifecycle/startup-native.ts:23–70` hydrates feed cache, preview and source. Session identity gates scheduled head and network policy. `app/index.tsx` also keeps a visited Home alive when another route wins focus. Separate process launch, warm foreground, back navigation and tab reactivation in every measurement.
2. `features/feed/lib/home-preview.ts:16–67,90–120` permits six scoped, eligible Bluesky posts for up to 24 hours using receipt time. The native cache in `features/feed/state/feed-store.ts:477–486` has a seven-day retention limit, eight tabs and two pages per persisted entry. The five-minute head freshness interval lives in `packages/protocols/src/feed-authority.ts:13`. Retention, elapsed time since a fetch and post creation time answer three different questions. Preserve the offline window.
3. `features/home/components/home-screen.tsx:263–340` waits for signed-in composer height, keeps discovery variants, and enables neighbors. `features/feed/components/feed-list.tsx:357–480` selects a variant, account, profile scope, source and locale. The external store activates only for the active eligible tab. Home combines this with native rows and World inserts. Measure these branches separately.
4. `feed-list.tsx:1429–1479` gates first display on session, policy and source readiness. After **2,500 ms** the effect can mark the scope opened and call `showPreview`. This is a timeout in an effect with dependencies. It is neither a guaranteed two-and-a-half-second render time nor measured API latency. Record timer creation, cancellation and firing relative to the same launch.
5. **Deterministic stale-preview path.** `features/feed/lib/bluesky-feed.ts:205–222,383–405` keeps preview items if a normal replacement arrives after preview exposure. It adopts the live cursor and stores unseen IDs in `newItems`. The test at `bluesky-feed.test.ts:10–34` asserts exactly this behavior, even without a reader gesture. Reproduce with saved A, delay live B+A beyond exposure, then resolve it. The first item remains A until acceptance. Also test live B+C without A, partial results and invalidated previews. The cursor must still yield a continuous timeline.
6. Native handling differs. `features/feed/state/use-feed.ts:171–178,380–425,480–550` tests whether a retained window may merge immediately. `feed-list.tsx:563–572` requires an unopened scope, connectivity, no drag, **no memory entry** and offset at or above the top. A remembered zero and an absent key differ. `saveOffset` around line 1045 can store zero. Trace the order of passive layout events, key changes, foreground and first activation before concluding the reader moved. Later native probes explicitly buffer unseen posts even at the top (`use-feed.ts:282–311`).
7. Check mixed ordering after acceptance in `packages/protocols/src/feed-coordinator.ts` and `features/feed/lib/home-pull.ts`. Latest applies a timestamp cutoff to backfill. Ranked discovery counts unseen rows. Following may have two notices. Verify that the count, accepted IDs and first rendered card agree for each variant.

**Fix target.** Give the initial response for each source one opportunity to replace or merge into an untouched, focused opening at the top, including a preview exposed by timeout. Drive that decision from actual reader intent and a launch/scope generation. Expiry of a placeholder timer, a measured offset of zero and a programmatic layout pass do not establish reader intent. Preserve the anchor once a reader scrolls, selects a card, starts playback intentionally, edits, changes scope or restores a meaningful position. A later poll should never continuously reorder a live timeline. Discard late replies for a previous viewer or feed. Keep exclusions, restricted media rules, cursor semantics, dismissal, impression deduplication and offline history intact. Update the existing slow-response test to cover both untouched and engaged cases before changing the branch.

### H-B • Invisible or delayed new-post control • P0

- The screen/tree mismatch is a strong reason to inspect stacking. The inline editor is an absolute pager overlay at header height with z-index 1 (`home-screen.tsx:263–281,365–374`). The notice is inside the list plane, translated by 56 to 0 layout units as the header moves (`home-screen.tsx:57–64`, `feed-list.tsx:2154–2189`). The button starts at top 12 inside its own parent (`new-content-pill.tsx`). A high child z-index alone cannot prove it is above the editor. A tree node alone cannot prove it is visible or hit-testable. Capture both rectangles, clipping ancestors, touch target and alpha at rest, at 1, 16 and 56 units of travel, then after reverse drag.
- Place the notice in a consistently visible plane with safe area, composer, dropdown and dock geometry accounted for. Test both Following pills independently. Reserve an accessible hit target and ensure an unshown control cannot steal composer input. Do the same for the refresh indicator.
- `feed-list.tsx:1299–1362` combines queued, retained and World counts. If **either** tail is loading, the press records a pending scope and returns. A long tail can therefore delay an already-local head. Check failure, retry, blur, refresh and duplicate tap. Acknowledge the press within the next rendered frame. Separate head acceptance from tail completion with generation-aware reconciliation or bounded cancellation and deduplication. Preserve the tail cursor and the reader's place.
- Native `showNewPosts` (`use-feed.ts:631`) and external `acceptNew` are local prepend paths. The next step waits two animation-frame callbacks, changes anchoring and drives the native scroller (`feed-list.tsx:717–769,1335–1352`). The programmed duration in `features/feed/lib/feed-return.ts` is **round(260 + 85 × viewport distance)** ms. At 1, 10, 30 and 60 screens it requests 345, 1,110, 2,810 and 5,360 ms before extra stalls. The existing test explicitly expects over 900 ms at ten screens. This alone can explain a long glide. It does not explain a long pause before the first movement.
- Compare a bounded, interruptible return with a prepared destination window and short final motion on long jumps. Preserve reduced motion and new-drag cancellation. Measure tap → acknowledgement → first new row bound → first new row actually visible → stable top. Test Latest reordering, incoming World cards, mixed-source overlap and a new arrival during the return. Check that an invisible intermediate card earns no view.

### H-C • Pull has three competing outcomes • P1

In `components/feedback/use-pull-to-refresh.tsx:74–164` the simultaneous Android pan runs on JS, activates after 8 vertical units, fails outside ±16 horizontal units before recognition, tracks one pointer, and resets its baseline while away from the top. Extra travel at the top matters. A fast drag that merely reaches zero need not refresh. `features/feed/lib/home-pull.ts:31–46` selects refresh or reveal. In `feed-list.tsx:959–1044`, above a short threshold queued rows can be accepted **during** the gesture, before release. A shorter successful pull can step to the preceding item. A longer one requests newest. With no queued rows the same gesture can start three source refreshes. A retained notice or World-only update can take another branch. Verify cancellation after admission, paging while pulling, repeated pulls while busy and release as the source finishes. Provide a distinct visual state for each action before committing. Keep continuous movement on the UI thread where practical, with one JS decision per threshold or release. Measure the input path under image decode load.

## Blank Home viewport • P0 • reproduced on the physical phone

**Fastest reproduction.** Sign in with a populated mixed For you timeline. Accept the current batch, then move well beyond the initial render window. In this run Z04 used ten up-flings (711,2360) → (716,455), 75 ms between gestures. Z05 added twelve (745,2300) → (746,545), 50 ms apart. Z06 alternated six (727,2220) ↔ (728,510), 40 ms apart, ending with the dock visible. Allow the screen to settle. Tap the selected Home dock icon once at (226,2682), Z07. The existing cards move away, the header and bottom navigation survive, the **entire reading area repeatedly loses content**, several fragments reappear in between, and the original top eventually fills. No navigation away or fresh install is required. Distance in rows will vary with the live content.

### What the recordings distinguish

| State | Evidence | What it rules in or out |
| --- | --- | --- |
| Empty white reading area | Z07 return at 2.87, 3.20, 3.53, 3.87 and 5.20 s | Header, tab strip and dock survive. No shimmer, row text, media or error is visible in the center. This is more than an image failure. |
| Partial fill | Z07 at 2.53, 4.20, 4.53 and 4.87 s | A fragment of a card is visible at one edge while much of the other edge is empty. Score edge gaps separately. |
| Waiting at loaded tail | Z04–Z06 forward recording at 5.37, 6.06, 9.40, 10.35 and 12.49 s | The preceding card stays above pale placeholder rows. These are meaningful loading states, though the long pauses impede reading. |
| Missing article art | Forward recording at 9.00 and 10.80 s | The reserved rectangle is empty while its caption and other rows remain. Need a poster/error fallback and request attribution. |
| Stable end state | Z07 around 5.87 s and the post-run tree | Original accepted head returned. A post-gesture screenshot or a test asserting only final scroll offset would miss the defect. |

The recording used the actual phone display. I decoded grayscale at 145 × 320 with area sampling. For x=6…138, y=67…286 count samples below 222 on the 0–255 scale. Mark a frame nearly blank below 0.5% dark pixels in that area. Count until the next presentation timestamp using the variable-rate MP4. This excludes the header and dock and detects functionally empty reading areas. It cannot prove every pixel of the full panel was empty. I reviewed frames visually as a cross-check. This light-theme threshold is specific to this experiment. It should not become the sole regression assertion.

| Z07 reading-area gap | First frame to last, zero-based | Approx. ms to next nonblank |
| --- | --- | --: |
| 2.543–2.962 s | 62–85 | 419 |
| 3.058–3.483 s | 92–105 | 424 |
| 3.516–3.650 s | 108–115 | 134 |
| 3.732–4.017 s | 120–136 | 285 |
| 4.174–4.191 s | 146 | 16 |
| 4.250–4.491 s | 151–154 | 240 |
| 4.616–4.714 s | 157–161 | 98 |
| 5.053–5.503 s | 173–191 | 450 |

Across 391 captured frames, **92 met the threshold for 2.067 s**. Even requiring an exactly uniform sampled area leaves 85 frames and 1.768 s. At 3.199 s min=max=249 across that region. These are captured display intervals, not independent counts of Android missed deadlines. The 1,018-frame forward clip never crossed the same near-blank threshold. A separate check on the middle and lower bands, verified against the skeletons, found three prolonged low-detail spans at 5.224–6.197, 9.237–10.462 and 12.617–13.124 s. The longest was about 1.22 s. The loading footer is two skeletons in `feed-list.tsx:1843–1857`. It can stop forward progress even while the compositor continues animating.

### Where to look and how to tell causes apart

1. **Start with return motion.** `feed-list.tsx:717–789` schedules a scroll every frame through the native scroll ref and switches anchoring via `returning`. The dock reselect and acceptance paths share this return. A uniform background during an animated traversal of previously loaded content makes an unfilled render window a leading hypothesis. It does not prove the recycler is solely at fault. First A/B the current glide against a prepared direct placement at the same already-loaded destination, keeping the server responses, images and row IDs constant.
2. **Measure list coverage, not just speed.** On the same clock record viewport top/bottom, content height, target offset, native offset, actual laid-out first/last cell bounds, visible key count, row count, list mount generation, data reference generation, anchor enabled, direction and velocity. Sample from the native or UI thread into a bounded ring. On the first gap retain the preceding and following two seconds. Compare the viewport to the union of laid-out opaque row bounds. If rows exist but bounds trail the viewport, prioritize overscan scheduling and return velocity. If bounds cover it but pixels disappear, inspect clipping, transformed layers, alpha, occlusion and recycling. If data reaches zero, inspect re-keying, partial replacement, focus loss and render branches.
3. **Separate paging from virtualized rendering.** Capture distance remaining at tail request, time to response, normalize/merge, first mounted cell and first visible pixels. `feed-list.tsx:2080–2153` uses FlashList, 3.5 screens for end-reached and a recycle pool of 24. `features/feed/lib/feed-render-window.ts` returns zero before presentation, 500 offscreen and 2.25× height bounded to 1,200–2,400 when active. `mixed-feed-rows.ts:latestWindow` can withhold already-fetched rows until another cursor advances. Test independent slow native and external tails, sparse pages, duplicate-only pages, stale cursors, manual continuation, failures, offline exhaustion and World-only continuation. Guarantee progress or an explicit retry/end state. Keep existing rows readable through replacement.
4. **Minimize work per visible change.** Inspect mixed ordering and group transforms at 1188–1278, World insertion at 1686, two viewability paths at 871–957, and prefetch at 1699–1747. The helper in `feed-prefetch.ts` scans up to 20 posts, targets up to 16 URLs and limits active calls to four per queue. Verify actual concurrent queues across retained lists. A/B stable text-only rows, poster-only, image grid and video. Measure row mount, image decode/upload, first video frame, cache hits, ref reuse and work after blur. Preserve policy checks for protected media. Avoid a blanket increase in overscan or unbounded prefetch given the observed memory footprint.
5. **Check the adjacent page.** `feed-list.tsx:1963–1987` can return null for an inactive loading tab. `feed-pager.tsx:76–85,280–295` retains a range, and `pager-navigation.ts` hands off at 20 units before the 56-unit release distance. A partly visible neighbor can be mounted without a usable body. Test a 19/21/55/57-unit drag, cancel, reverse and rapid reselect. This is a separate potential blank from the proven Z07 vertical return.

**Exit test.** Replay the exact sequence at 1, 10, 30 and 60 viewport depths in both directions, with a tap on the pill and with dock reselect. Include a new drag halfway through a return, a refresh completing during a fling, and a header toggle while media dimensions resolve. Require zero entirely empty presented body frames when loaded rows cover the target, no repeated edge gaps, no old-position snap after landing, the same first eligible ID as the accepted head and no false intermediate impressions.

## Explore flicker and other moving lists • P0

### Evidence in the supplied recording

The supplied WhatsApp MP4 is 386 × 850, 13.7692 seconds, 756 decoded frames. This is a separate observation from the realme session. The recording gives no reliable app build, pressure or native event log. The nominal stream rate is misleading. Use presentation timestamps, with a mean of about 54.9 encoded frames per second. This is not the app's rendering rate.

I inspected frames visually, then measured the orange underline beneath For you in all frames. With the source at native resolution and a top-left origin, at x=126 scan y=65…149 for R>200, G<175, B<110. Use the last matching y. The extended bar places it near 133, the collapsed bar near 83. Classify y<94 as collapsed and y>125 as extended, retaining the previous classification in between. Initial state extended. The following are first crossings in seconds, rounded to the nearest millisecond.

| Collapse | Reopen | Notes |
| --- | --- | --- |
| 0.971 | 1.171 | Same two-column grid through the reversal |
| 2.419 | 2.702 | Second short reversal |
| 5.666 | 7.098 | Longer hidden interval |
| 7.630 | 8.081 | Header, tabs and dock change together |
| 8.280 | 8.430 | Hidden band lasts about 150 ms |
| 8.596 | 9.778 | Returns to the hidden band 166 ms after reaching the shown band |
| 10.194 | 10.543 | Partial intermediate movements also occur |
| 11.758 | 11.893 | Hidden band lasts about 135 ms |
| 12.475 | — | Remains collapsed to the end |

**The most useful regression slice is 7.630–8.596 s.** Five alternating band entries in 966 ms. At 7.55 s the avatar and action icons intrude into the status area. At 7.72 s the header is hidden. At 8.05 s it is partly back. At 8.55 s it is fully visible and by 8.72 s it is hidden again. The right-hand purple card and neighboring text remain identifiable. The gray contact marker moves slightly. This confirms repeated chrome motion during the gesture, without establishing a perfectly stationary fingertip. It is distinct from an entirely empty feed. Do not count every reversal in the entire clip as a defect. Compare gesture direction with the actual offset and animation target in a new trace.

### Why Home and Explore diverge

- In `features/home/components/home-screen.tsx:55–64,235–265` the pager stays fixed. `features/feed/components/feed-list.tsx:961–978,1081–1160` tracks drag and momentum separately, rebaselines idle changes, rejects old momentum ends during a new drag and latches a reverse reveal. The reader can interrupt a fling without an immediate opposite hide. The loader floats over a stationary list.
- In `features/explore/components/explore-screen.tsx:254–320` the animated wrapper moves **both controls and the pager** with a negative bottom margin. At 1011–1039 every active scroll offset can feed the visibility decision. There is no equivalent Home drag ownership check there. At 1375–1428 a second translated wrapper moves the list during pull. A moving Android scroll ancestor can change the coordinates relative to the finger. A correction can then look like a direction change. This is a strong, falsifiable explanation for the loop. A pull translation alone cannot explain a mid-list reversal.
- `features/feed/lib/header-visibility.ts` tracks a directional extremum with 12-unit slip and a default hide boundary of 100. `features/home/components/mobile-header.tsx:118–145` listens to global state and starts a 220 ms animation. The video includes reversals shorter than this. Inspect how often a running animation is stopped and restarted. Also record mount, blur, focus and visibility publisher identity to detect a retained route competing for the shared value.
- `features/explore/components/people/explore-people-screen.tsx:698–730` uses a separate JS scroll handler and pull transform. `features/explore/lib/explore-navigation.ts` uses a different draw distance from Home and a width-dependent column count. Check the Gust rail's horizontal drag inside a vertical hold, image height changes, suggestion insertions, tab restoration, video activation and a slow response while the header is moving.

### Verification and rollout

1. On the device E01 scrolled up 1,050 px over 550 ms. E02 delivered the four-sample path (898,1330) at 0 ms → (898,1660) at 380 ms → same point at 1,350 ms → (898,1661) at 1,420 ms. E03 dragged back down 1,570 px over 300 ms. No fresh phone video is implied by these frame counts. Re-run at top, mid-list and while decelerating. Record raw touch position, local position, list offset, baseline, drag ID, momentum generation, pull distance, visibility state, animation target and frame time on a common clock.
2. A/B one variable at a time. First pin the scroll parent and animate only chrome over a reserved inset. Then port the motion and reverse-drag rules. Then decouple the refresh indicator. Check for a gap at the top, a missing last row, stale hit targets and a dock covering the bottom card. Verify zero additional show/hide decisions through a one-second stationary hold after the intended transition and at most one reveal on a deliberate reverse.
3. Apply the same test to `communities-screen.tsx:598–716`, `community-detail-screen.tsx:727–804`, `lemmy-reader-list.tsx:86–130`, `hackernews-screen.tsx:115–159`, `hn-feed-tab.tsx:198,361`, and `world/world-screen.tsx:458–462,547–550,606–619`. World moves its outer wrapper but applies the pull translation to the notice. Its hide boundary is 20. Preserve each route's geometry. `features/profile/components/profile-feed.tsx:915` already documents the fixed-list approach. Use it and Home as controls.
4. For refresh specifically, `components/feedback/android-pull.ts` applies 0.55 resistance and a threshold of 90. More than 163.6 layout units **after** the baseline are needed to exceed it, roughly 487 physical pixels at the observed density. A 330-pixel hold tests reversal and cancellation. A long drag starting exactly at the top tests refresh. Do not label every short hold a missed refresh. Verify loader appearance, exactly one request generation, outcome and return to rest for timeout, cancellation and success.

### Matched Android recording and control

The simpler recorded path used Z08 to move up 1,480 px, the E02 gesture twice at Z09 and Z10, a long return at Z11 and a 1,155 px pull at Z12. At 580 × 1280 the underline moves between approximately y=126 and 202. Measure the last orange pixel at x=195 in y=103…209, red>200, green<176, blue<116. Hysteresis bands are y<140 and y>190. The 1,133-frame control clip crosses into hidden at 2.259 s, extended at 5.297, and stays there. A simple down-and-release smoke test can pass.

**The second recording reproduced repeated reversals.** Z14 and Z15 each requested one continuous contact with 121 samples spaced 20 ms apart, duration 2,400 ms. Start at (951,1860), slide up 1,100 physical pixels over 480 ms, pause through 600 ms, reverse down 132 px over 440 ms, then stay within ±4 px of the endpoint. To regenerate the exact path, for i=0…120 set x=951 and y equal to the nearest integer to `1860 − 1100 × min(i,24)/24 + 6 × clamp(i−30,0,22) + (i>52 ? 4 × sin(i/5) : 0)`. Use radians. The input controller may stretch time. The clip clock and requested sample clock are separate.

| Realme hold clip, 788 frames | First entries into each band in seconds |
| --- | --- |
| Hidden | 1.803, 3.146, 5.311, 9.842, 10.976, 11.707, 12.333 |
| Extended | 2.402, 3.718, 8.850, 9.958, 11.432, 12.215 |

The two gestures requested one substantial up and down movement each. The recording shows **13 band entries**, including five between 10.976 and 12.333 s. The same pair of columns remains on screen while the dock slides in and out. At 11.20 s it is hidden, at 11.45 it is back, and it retreats again. Z14 and Z15 recorded 222/368 and 284/369 janky frames. Their dense input stream also costs more to deliver than the control. Compare behavior first, then profile an equivalent manual gesture. This independent phone reproduction increases confidence in the supplied clip's symptom. Tracing the actual offset feedback is still required to prove the cause.

## Navigation, drawers and memory

### Returning Home is a larger problem than opening many destinations

| Transition | Sample | Package p95 / p99 ms | Longest retained completed frame | Evidence |
| --- | --- | --: | --: | --- |
| Messages → Home after Settings, Explore, World, Communities, camera and Gusts | N08 | 800 / 800 | 847.58 ms | 7/12 missed. Very few completed frames in this window. |
| Home → Explore | V02 | 46 / 150 | 197.7 ms | Restored People. |
| Explore → Home after scrolling | V04 | 32 / 800 | 820.93 ms | 80 skips plus two long HWUI events. |
| Home → Explore again | V05 | 53 / 200 | 212.6 ms | Returned to For you. |
| Explore → Home again | V06 | 38 / 121 | 455.52 ms | Only 8/118 classified janky. A long outlier still matters. |
| Home → World | V07 | 53 / 150 | 180.5 ms | All selected. |
| World → Home | V09 | 350 / 350 | 393.23 ms | 10/12 missed. |
| Explore → Home after dense holds | V16 | 32 / 40 | 42.1 ms in early window | Immediately afterward, 92 skips and 946/862 ms HWUI events. |

The directional difference persisted in more than one process. V04's retained outlier had a 19.93 ms deadline. From intended vsync, input started at 78.03 ms, draw at 88.60, sync queued at 344.29, sync started at 346.07, draw commands began at 738.48, swap at 819.10 and completion at 820.93. The draw-to-queue interval alone was 255.69 ms, followed by 392.41 ms from sync start to command issue. N08 likewise reached draw at 233.83 ms, queue at 517.47, issue at 775.77 and completion at 847.58. B04 had a different signature, with 474.53 ms elapsed by actual vsync. These spans can include waiting and scheduling delays. They do not identify JS execution time. The GPU p95 of 5–6 ms on V04 and N08 does not exclude an occasional GPU or buffer stall.

**Inspect the following as a single return transaction.**

1. `features/home/components/mobile-bottom-nav.tsx:345–375` navigates other routes, warms World on press-in and uses `dismissTo("/")` for Home. Reselecting Home uses a scroll request. Test all three operations and ordinary system Back separately. A deep-link launch is a fourth path.
2. `app/_layout.tsx:182–220` contains the resume gate, deferred observers, per-route profile layout and stack activity settings. Home has a separate activity override. `app/index.tsx` retains a visited Home. Trace route count before and after dismiss, each mounted header and pager, focus subscriptions, editor WebView lifecycle, active player, pending image work and when Home becomes touchable. Expect a different cost for detaching a whole stack versus a single route. R15's Back Home replacement produced the October/December pair again in the very same PID as B06. A root link and a dock dismissal must be tested independently.
3. `lib/interaction/navigation-motion.ts` selects the Android stack preset, post fade and media transition. The Android resources under `apps/mobile/plugins/page-transitions/anim` include 250 ms opening and 190 ms closing components. Several measured frames individually exceed an entire intended transition. First isolate reactivation, mounting, drawing and layer synchronization. Shortening the animation cannot repay a blocked render.
4. On a profiling build, mark press-in, press, dispatch, transition start/end, focus, first target layout, first non-placeholder frame, first interaction accepted and old-route cleanup. Correlate UI thread, RenderThread, Hermes, Fabric mounting, GC, bitmap upload, player pool, GPU fences and SurfaceFlinger FrameTimeline. Compare a fixed local feed with live data. Repeat one change per run, starting with a paused player, deferred offscreen content, then a lightweight editor placeholder that preserves draft state. Keep native gestures and reduced motion.
5. Record for at least five seconds **after** the last visible transition. V16's sample stopped at 07:25:36.457. The 92-frame warning arrived at 07:25:37.865 and HWUI at 37.921 and 37.970. That is temporal association, not proof that the press alone caused late work. The snapshot helper itself can add load. Repeat without collecting the tree until after the trace.

### Sidebar comparison on the same Home feed

| Drawer open | Runs | Jank per run | Pooled jank | p95 per run | Largest retained duration |
| --- | --- | --- | --: | --- | --: |
| Home right | D01, D07, D09 | 54/65, 28/29, 29/29 | 111/123 = 90.2% | 46, 150, 150 ms | 231.6 ms |
| Profile left | D03, D05, D11 | 13/43, 11/46, 15/45 | 39/134 = 29.1% | 28, 24, 29 ms | 55.2 ms |
| World | W01 | 12/13 | 92.3% | 200 ms | 246.6 ms |
| Community directory stats | C01 | 12/21 | 57.1% | 77 ms | 96.0 ms |
| Community detail | L10 | 17/26 | 65.4% | 85 ms | 120.5 ms |
| Bookmarks stats and history | L02 | 12/12 | 100% | 125 ms | 155.1 ms |

The Home comparison used the same signed-in process and selected route, with open order right, left, left, right, right, left. Median sampled frame interval was around 8.33 ms for each open. Background content, source refreshes, caches and scope differ across the other drawers. Pooled percentages weight actual frames. These are small samples. Right close was also poor at 25/33, 27/27 and 28/30. The left controls were 11/35 and 13/32 before opening Settings from the third.

- `features/home/components/profile-sidebar-layout.tsx:55–107` memoizes the viewer drawer and enables preload for focused Android Home. `components/surface/sidebar-reveal.tsx:92–115,230–277` uses a 280 ms motion, distinct treatment of the preloaded drawer, and an Android hardware texture on the foreground while moving in the preloaded case. The default branch only mounts when active. Check both clipping and cost of rounding plus shadow.
- `home-screen.tsx:215–225` passes the right rail without the same preload. `home-right-sidebar.tsx:31–84` places the source menu, trends, account suggestions, recents and footer in one subtree. D01→D03 view counts fell after close. Repeated openings D07 and D09 each showed 4,276 views, falling to 3,736 on Back. This is compatible with mount/unmount churn. It does not prove each view is expensive.
- First A/B a stable cheap shell, then defer trends/suggestions until settled, cache data by viewer/policy, keep layout fixed as avatars arrive and pause hidden list work. Test texture independently of preload. Measure first movement, peak graphics memory, close and reopen after 30 s. Only keep content warm if the memory comparison supports it. Protect drawer Back, edge-swipe arbitration, theme, reduced motion and accessibility isolation. Profile is a useful comparator with residual misses.

### Memory and media pressure

| Same-process checkpoints | Android total PSS | Graphics | Views / WebViews | Observation |
| --- | --: | --: | --: | --- |
| H00, already warm | 1,108,722 KB | 430,368 KB | 4,161 / 1 | Video idle reference. |
| E05, Explore People | 2,082,221 KB | 944,924 KB | 6,375 / 2 | After Settings and both Explore grids. |
| F04, deep pill | 2,206,847 KB | 957,508 KB | 10,208 / 1 | High pressure after mixed scrolling. |
| B03L, new process | 636,379 KB | 175,736 KB | 3,063 / 1 | Restarted baseline, no previous route stack. |
| R10 → R13 | 1,833,553 → 2,096,435 KB | 663,272 → 881,532 KB | 9,410 / 1 → 9,514 / 4 | Support then three stacked legal links. |
| L09 | 2,270,841 KB | 806,988 KB | 14,244 / 5 | Peak sampled PSS, about 2.17 GiB. |
| Z01 → V16, another process | 402,215 → 2,059,994 KB | 99,088 → 935,996 KB | 624 / 1 → 8,139 / 1 | Early launch versus exercised Home, several routes and recordings. |

The first three rows belong to PID 9649, B03L through L09 to 28963, and the final pair to 5422. Some samples declined. A growing live stack, image caches and OS accounting can all increase these numbers. A leak has **not** been established. L09 includes deliberate deep-link stacking and is a stress case. Compare 10 identical push/pop cycles and 10 identical dock loops, sampling after 30 s idle, after trim and after natural GC. Track per-screen view roots, WebViews, surfaces, decoder count, active image requests, JS heap and retained native bitmaps. Look for a plateau at equal stack depth. Include a lower-memory phone before raising draw distances.

### Log observations worth preserving

- 07:14:58.537 and 59.297 UTC, PID 9649, Choreographer skipped 32 and 48 frames after F04. Twelve ExpoImage 404 entries occurred from 07:14:58.584 to 07:15:02.842. Z03 and Z13 also had long work after the short counter windows. A late image failure and a stall can share a trigger without one causing the other.
- The sanitized filter captured 138 image 404 status lines, one 401 and one 403. These count log records, not unique resources. Group by a privacy-safe asset class, requested size, cache outcome, visible versus speculative use and response status. Verify request coalescing. Avoid repeated 404 fetches and preserve a correctly sized fallback. On authorization loss remove restricted content and refresh entitlement through the supported client path.
- B03 emitted 30 skipped frames at 07:16:06.850. B04 emitted 57 and B06 emitted 34. Z03 emitted 63 at 07:21:10.241 after its counter window. Z13 had 31 and 45 at 07:24:27.795 and 28.469. Use `events.csv` with `windows.csv` and retain a trailing interval. A warning does not specify which React component ran.
- H00, a three-second no-input Home sample with media, was 21/24 janky, with 20 slow-upload counts and p95 46 ms. It is an active media baseline. Avoid subtracting it from action windows. Compare a paused video, a text-only feed and a fully quiescent route.

## Route and section coverage

This inventory covers the 56 files under `apps/mobile/src/app`, including wrappers, layouts and redirects. **Measured** means the identified action has counters and a destination or result check. **Partial** means the observed surface did not exercise every internal state. **Review** identifies a source path and a test still needed. Review rows carry no invented device timings. The relevant source for a named route is `app/<route>.tsx` or its `index.tsx` plus the feature named in the row. Cross-check the action ledger for the exact counts.

### Entry, Home, search, discovery and short video

| Route or surface | Coverage and finding | Next test or implementation boundary |
| --- | --- | --- |
| `_layout`, `index` and resume | Measured B01–B03, Z01, N08, R15, V01, V04, V06, V09, V16. Same stale pair even on one in-process replacement. | Trace launch cache reads, identity/policy, deferred sync, composer height, player ownership and route hydration. Start from Home and a non-Home resume target. Verify only the intended screen mounts its editor. |
| For you, Trending, Latest, Following | Measured H04–H06, V10–V13. Latest p95 38 ms, Following 42 ms, return to For you 250 ms. Trending menu return V13 p95 450 ms. | Compare tapping to swiping, late gesture cancellation, switching with a pending tail, mixed versus single source, guest/session upgrade, restoring each position and changing active recommendation profile. Confirm no tab shows a previous account. |
| Inline composer and dock | Partial. Home had a WebView editor, Fleet/Gust selector and disabled empty submit. N05 opened the camera from Create Post. | Time focus, keyboard insets, editor content height and tab changes with a draft. Check a long multiline draft, emoji, paste, attachments, canceled sheet, local draft recovery, upload failure and returning from camera. Keep all writes in a test account. |
| Profile and right sidebars, source menu, trends, recent items | Measured D01–D11. Closed profile controls appeared in inspection trees despite the visible page. The code sets accessibility hiding, so this is a verification lead. | Use TalkBack to test focus order, edge opening while a pager is moving, interrupted close, backdrop hit test, recents growth, suggestions, chip overflow, update timing, offline state and changing theme without stale colors. |
| Spotlight and network search | Measured X01–X02. Entry 22/26, exit 17/20 missed. Both p95 109 ms. All-networks selection and focused field present. | In `features/search/components/spotlight-modal.tsx` separate modal mount, autofocus, keyboard animation, recent history and suggestions. Type quickly across ASM, Bluesky and Mastodon, change filter mid-request, clear, reopen and restore focus. Verify late results cannot replace a newer query. |
| `discover` For you, Gusts rail and grid, People | Measured N01, E01–E05, V02–V05, V14–V16 and recorded holds. First N01 snapshot still said Loading Explore items. E00 later had real sections. E04/E05 p95 65/77 ms. | Test card width changes, image aspect ratios, video/poster swap, rail-to-grid gesture handoff, People search and filters, tabs selected before hydration, restored offset against changed data, pull at both ends and no badge jumps. |
| `gusts` | Measured N07, G01–G05. Next page 3/213, reverse 23/105. Following p95 69 ms, return 21 ms. | `gusts-screen.tsx:917–954` renders two initially, batches three, uses a five-page window, clipping and fixed-height paging. Verify one audible player, correct index after interruption/rotation, buffer spinner, first video frame, seek, pause/hold, split view, captions, Eddies and backgrounding. UI frame smoothness cannot establish video playback smoothness. |
| `hashtag/[tag]` | Measured R04 via tag link, p95 44 ms. | Recheck encoded and long tags, empty and moderated tags, source picker, rapid next page, return to original card, source failure and repeated tag navigation. |
| `hackernews` and `world` | Measured N02, W01–W04, R03, V07–V09. Legacy link really redirected to World → Tech → Hacker News. Science pull p95 14 ms, World drawer 200 ms. | Profile `world-screen.tsx:543–620`, first four rows, window five, end threshold 1.8, category filters, search, source chips, story grouping, fresh-story button, long headlines, card art and save failure. Verify a slow old category cannot overwrite the next. The old standalone HN implementation is a review target only where still mounted. |

### Communities, discussions, messages and alerts

| Route or surface | Coverage and finding | Next test or implementation boundary |
| --- | --- | --- |
| `communities` | Measured N03, C01–C02, C08. Directory, joined and popular rails, search field, stats and category filter. Gaming selected, p95 101 ms on 15 frames. | Separate directory load, nested horizontal rails, discovery results and sidebar. Check filter churn, empty categories, tall cards, pull while a rail moves and restored query. The list uses unclipped rows and 0.6 end threshold. |
| `communities/create` | Review. Redirect into the directory with the create flag. | Test eligibility, one-time opening on resume, validation and keyboard insets. Double press and Back should not duplicate sheets or accidentally create a community. |
| `a/[slug]` | Measured C03–C05 and L09–L11. New sort, mature-content gate, pull, sidebar and Back. No restricted media was revealed. C05 had a 289 ms frame. | Verify sticky header, sort restoration, loaded rules and member rows, mature gate, layout while media metadata changes, no duplicate subscription after switching slugs and separate top-level versus nested gestures. |
| `communities/lemmy` | Measured C06–C07. Active reader p95 29 ms, exit 89 ms. | Test sort switching, deep nested replies, compact header, sidebar, voting state without mutation, offline tree, long federated identifiers and return to the same directory position. |
| `a/[slug]/posts/[postId]/index`, `[post-slug]`, `media/[index]` | Partial. T01 used Eddies inline from community detail. It did not establish a separate post route. T02 Back exposed the preceding external profile after the stack of links. | Test canonical, renamed and wrong-community links, media index and back stack. Confirm whether Back is intended to collapse the editor first. Test a typed draft and keyboard with seed data. Do not treat the inline field as evidence that every wrapper works. |
| `a/[slug]/chat`, `chat/[channel-id]`, `chat/[channel-id]/threads/[thread-id]` | Review. No live channels entered. | In `community-chat-screen.tsx:1489–1512,1672–1690` trace channel selection, viewability, failed index placement and older-page threshold 0.3. Seed a long channel, slow images, simultaneous replies and an archived thread. Preserve unread anchor, thread jump, keyboard and back target. Check leave/rejoin cleanup with fixtures. |
| `messages/_layout`, `messages/index` | Measured N04 and M01–M03. All, DMs and Dens. Dens label said **“1 conversations”**. M01 missed 13/16 deadlines even though p95 was 24 ms. | Fix singular accessibility text at `conversation-list-screen.tsx:451`. Trace identity setup, preview scheduling, unread subscriptions, list filters, rail and search without retaining message content. Check fast switching, long names, small text areas, skeleton and cache restore. |
| `messages/[conversationId]/index` and `messages/join/[code]` | Review. Opening private conversations can create read receipts. No live join was attempted. | Seed an account with 1,000 rows, a middle-history anchor, media, replies and a pending draft. Exercise jump to search result, inset changes, live arrival while reading older messages, failed retry, reconnect, expired invitation and Back. Inspect `message-thread-screen.tsx:1838–1890`, stable keys and conditional older-page loading. Preserve existing confidentiality and participant checks. |
| `notifications` | Review. The header button was present. `notifications-screen.tsx:278–301` marks all read on focus, so this pass preserved the user's unread state. | Seed both All and Mentions, grouped duplicates, push-disabled banner, slow next page, retry, stale badge, interrupted focus and deep-link routing. Measure grouping and unread updates independently with a test account. |

### Profiles, posts, media, library and federation

| Route or surface | Coverage and finding | Next test or implementation boundary |
| --- | --- | --- |
| `users/[username]` | Measured R05, P01–P07. First tree had the profile header and loading posts. Gusts, Responses, Eddies, Amplified and Media all selected correctly. Returning to Posts produced a 338 ms outlier. | Trace header collapse, image/cover decode, badges, tab fetches, following status, profile refresh and anchor restoration. Compare self to public, private, blocked, absent and long-name profiles. Test the profile pull implementation as the stationary control. |
| `users/[username]/followers` and `following` | Measured R06–R07. Followers 4/101, Following 18/55 missed. | Exercise search cancellation, duplicate page, missing avatar fallback, fast list switching, zero results, follow-state rollback using a fixture and exact Back destination. |
| `posts/_layout`, `posts/[postId]/index`, `media/[index]` | Partial. X03 activated the center of a post, resulting in the two-item viewer. X04 Back had p95 300 ms on nine frames. The launch and community trees included media controls. Native permalink and native gallery need separate identification. | Trace cached detail versus live reconciliation, text versus media targets, collapsed quote, response chain, long Eddies thread, spoiler and error geometry, partial replies and missing post. Test gallery swipe, zoom/pan priority, rotate, previous video handoff, status/navigation restoration and expired access. |
| `external-post`, `external-media`, `external-profile` | Partial. X03 viewer on an external card and L08 Bluesky profile. L08 had Posts, Share and Following state. Text-only external discussion and Mastodon viewer still need dedicated runs. | Test cache miss, offline header, remote 404 and denied media, different aspect ratios, stale link preview, out-of-range index, external discussion pagination and profile tab changes. `app/external-media.tsx:73–161` revalidates visibility. Keep that behavior. |
| `bookmarks`, `history`, `external-library` | Measured R01, R02 and L01–L06. Fleets, Gusts and Lemmy tabs switched. R02 observed the loading branch only. Old library route redirects to bookmarks. R01 p95 65 ms versus 550 ms on L01 after a much deeper stack. | Re-run at equal stack depth before attributing the difference to bookmarks. Verify offline history actually populates, filter switch during load, history pagination, optimistic removal/undo on a fixture, totals, restore after media, stale thumbnail and stats drawer. |
| `external-following`, `bluesky-feeds` | Measured R08–R09 and L07 for following. Bluesky showed search and authors, Mastodon showed an empty-state prompt. Feed and starter-pack management reviewed only. | Test large lists, changing sources, generator details, pack preview, paginated feed and pinned-state restoration with disposable data. Ensure a late page cannot overwrite the other network and read-only preview never imports a pack. |
| `network/bluesky/index`, `network/bluesky/profile`, `network/mastodon/index`, `network/mastodon/profile` | Review. Compatibility routes redirect to external detail, media or profile after resolving the target. | Test valid, malformed, missing and repeated parameters, host mismatch, cold boot without network, already-open app and Back. One target screen and one fetch generation should survive a redirect. |
| `camera` and composer overlays | Measured N05/N06. Create Post opened camera with flash, gallery, shutter, flip and Fleet/Gust/Community actions. Close returned to Messages. No photo taken or media selected. | Measure preview readiness separately from route entry, camera resource release, denial, low storage, capture cancellation, permission return, editing, attachment tray, link preview, unsent draft, keyboard and interruption of an upload using safe fixtures. |

### Settings, identity, support and fallback routes

| Route or surface | Coverage and finding | Next test or implementation boundary |
| --- | --- | --- |
| `settings` | Measured S01–S06. Entry p95 150 ms. Profile → Account → Privacy → Security → Personalization → Network selected in turn. Android `settings-pager.tsx` requests an offscreen limit of children length minus one. Security has its own readiness branch. | Compare lazy expensive bodies against retaining all six. Preserve unsaved form values and scroll refs. Test rapid interrupting swipes, settings search to offscreen section, focus, session facts, blocked list, language, theme, profile media, topic picker and long account labels. Selection alone does not certify form readiness. |
| Network cards and account actions | Partial. Network tab was selected. No external account was connected, disabled or changed. | Exercise loaded/empty/error, profile switch, linked identity expiry, large interest sets, validation, disconnect confirmation, retry and offline policy on synthetic credentials. Verify old policy never briefly exposes excluded cards. |
| `(auth)/_layout`, `login`, `signup`, `verify-email`, `login-error`, `reset-password`, `confirm-reset` | Review. Signed-in state preserved. | Test fresh install, guest prompt, keyboard overlap, autofill, password visibility, back during request, code paste, countdown, expired callback, retry and success transition. Verify the guest tree is removed once, no duplicate Home fetch and no guest preview in the authenticated feed. |
| `support`, `(auth)/help`, `deletion-status` | Partial R10. Support uses the same HelpScreen. Email, support category and deletion-status entry were present. Lookup and sending were not exercised. | Test all three support steps on a seed environment, validation height, keyboard, progress persistence, offline retry and single submission. Test invalid/expired receipt, timeout and return without triggering deletion. Never log form data or receipts. |
| `legal/[document]` | Measured R11–R13. About, Privacy and Terms WebViews appeared. Older pages and support controls remained in the automation tree. Process WebViews rose from one to four on the link stack. | Test normal push/pop separately, document scroll restore, native Back, offline failure, fragment routing, focus escape and external-link handoff. Confirm with TalkBack whether covered pages are reachable. A retained automation node does not by itself establish a focus bug. |
| `+native-intent`, `+not-found`, `soon` | Valid links and legacy redirect measured. R14 Coming Soon had p95 200 ms. R15 Back Home restored the old pair. Unknown-path handling reviewed. | Test invalid link fallback and supported aliases through `features/network/lib/network-paths.ts`, duplicate link delivery, resume conflict and cold/warm entry. Ensure replacement cannot reintroduce an obsolete head after accepting one. |

## Complete device ledger

Read each row with its sample window in [windows.csv](windows.csv). The L suffix on B samples is cumulative. H00 is the idle reference. Z samples include the additional screen encoder. All other rows are individual action windows. Times are milliseconds. Low frame counts make p95 and p99 particularly sensitive to a single stall.

| Run | Gesture or destination | Missed / frames | % | p50 / p95 / p99 ms | Tail max ms | PSS MiB | Views |
| --- | --- | --: | --: | --: | --: | --: | --: |
| H00 | Home idle with video after small scroll | 21/24 | 87.5 | 34 / 46 / 121 | 52.5 | 1083 | 4161 |
| H01 | Small upward pan 415 px | 69/98 | 70.4 | 23 / 32 / 36 | 46.4 | 1147 | 4157 |
| H02 | Accept three pending posts | 13/17 | 76.5 | 25 / 46 / 46 | 47.5 | 1129 | 6221 |
| D01 | Home right drawer 1 | 54/65 | 83.1 | 34 / 46 / 150 | 170.2 | 1295 | 3914 |
| D02 | Back from right drawer | 25/33 | 75.8 | 32 / 65 / 101 | 101.6 | 1297 | 3736 |
| D03 | Profile drawer 1 | 13/43 | 30.2 | 17 / 28 / 40 | 55.2 | 1289 | 3739 |
| D04 | Back from profile | 11/35 | 31.4 | 25 / 46 / 46 | 50.1 | 1297 | 3736 |
| D05 | Profile drawer 2 | 11/46 | 23.9 | 14 / 24 / 25 | 29.7 | 1286 | 3739 |
| D06 | Back from profile | 13/32 | 40.6 | 32 / 48 / 53 | 54.6 | 1284 | 3736 |
| D07 | Home right drawer 2 | 28/29 | 96.6 | 27 / 150 / 150 | 231.6 | 1359 | 4276 |
| D08 | Back from right drawer | 27/27 | 100.0 | 31 / 69 / 73 | 96.9 | 1382 | 3736 |
| D09 | Home right drawer 3 | 29/29 | 100.0 | 32 / 150 / 150 | 189.3 | 1436 | 4276 |
| D10 | Back from right drawer | 28/30 | 93.3 | 31 / 57 / 61 | 85.5 | 1462 | 3736 |
| D11 | Profile drawer 3 | 15/45 | 33.3 | 19 / 29 / 36 | 37.2 | 1454 | 3739 |
| S01 | Drawer to Settings Profile | 21/48 | 43.8 | 19 / 150 / 200 | 227.5 | 1614 | 3678 |
| S02 | Account | 43/109 | 39.4 | 17 / 32 / 44 | 65.2 | 1608 | 3732 |
| S03 | Privacy | 61/113 | 54.0 | 17 / 29 / 42 | 61.4 | 1598 | 3732 |
| S04 | Security | 32/62 | 51.6 | 18 / 32 / 44 | 52.2 | 1520 | 3728 |
| S05 | Personalization | 7/25 | 28.0 | 23 / 44 / 46 | 58.7 | 1505 | 3728 |
| S06 | Network | 8/25 | 32.0 | 22 / 36 / 38 | 46.5 | 1506 | 3728 |
| N01 | Settings to Explore For you | 14/89 | 15.7 | 9 / 44 / 150 | 163.3 | 1629 | 4043 |
| E01 | Explore scroll | 47/158 | 29.7 | 23 / 36 / 42 | 56.0 | 1815 | 5276 |
| E02 | Explore reverse and hold | 75/284 | 26.4 | 21 / 34 / 42 | 36.6 | 1844 | 5276 |
| E03 | Explore return pan | 66/173 | 38.2 | 21 / 32 / 40 | 51.6 | 1842 | 5276 |
| E04 | Explore Gusts grid | 24/129 | 18.6 | 16 / 65 / 97 | 110.3 | 1968 | 5884 |
| E05 | Explore People | 23/40 | 57.5 | 28 / 77 / 101 | 107.5 | 2033 | 6375 |
| N02 | Explore People to World | 13/27 | 48.1 | 22 / 150 / 150 | 197.8 | 2002 | 4473 |
| W01 | World drawer | 12/13 | 92.3 | 38 / 200 / 200 | 246.6 | 1695 | 5400 |
| W02 | Close World drawer | 8/10 | 80.0 | 65 / 101 / 101 | 131.2 | 1672 | 4458 |
| W03 | World Science | 5/80 | 6.2 | 10 / 29 / 46 | 46.7 | 1655 | 4410 |
| W04 | Science pull | 6/191 | 3.1 | 11 / 14 / 36 | 18.9 | 1664 | 4405 |
| N03 | World to Communities | 16/27 | 59.3 | 29 / 44 / 57 | 58.7 | 1749 | 4788 |
| C01 | Community stats and history | 12/21 | 57.1 | 29 / 77 / 85 | 96.0 | 1747 | 5391 |
| C02 | Close stats | 6/17 | 35.3 | 38 / 57 / 57 | 72.4 | 1750 | 5186 |
| C03 | Open joined ASM community | 15/95 | 15.8 | 10 / 38 / 109 | 110.8 | 1838 | 5764 |
| C04 | Reverse and hold on detail | 11/263 | 4.2 | 11 / 19 / 26 | 30.8 | 1777 | 5752 |
| C05 | Back to directory | 2/6 | 33.3 | 89 / 250 / 250 | 289.2 | 1766 | 5423 |
| C06 | Open Lemmy community | 8/129 | 6.2 | 7 / 29 / 46 | 62.5 | 1817 | 5734 |
| C07 | Back from Lemmy | 12/16 | 75.0 | 34 / 89 / 89 | 88.8 | 1774 | 5341 |
| C08 | Filter Gaming | 6/15 | 40.0 | 14 / 101 / 101 | 105.9 | 1761 | 4912 |
| N04 | Directory to Messages | 23/36 | 63.9 | 27 / 57 / 85 | 84.9 | 1825 | 5106 |
| M01 | Direct messages filter | 13/16 | 81.2 | 14 / 24 / 24 | 26.8 | 1809 | 5081 |
| M02 | Dens filter | 3/6 | 50.0 | 13 / 21 / 21 | 24.4 | 1746 | 5024 |
| M03 | All conversations filter | 9/12 | 75.0 | 15 / 30 / 30 | 30.4 | 1751 | 5090 |
| N05 | Create Post camera | 7/36 | 19.4 | 11 / 57 / 81 | 80.5 | 1763 | 5129 |
| N06 | Back to Messages | 6/36 | 16.7 | 15 / 28 / 48 | 50.4 | 1787 | 5131 |
| N07 | Messages to Gusts | 16/84 | 19.0 | 9 / 25 / 69 | 72.2 | 1805 | 5625 |
| G01 | Next Gust | 3/213 | 1.4 | 9 / 13 / 15 | 57.4 | 1872 | 6081 |
| G02 | Previous Gust | 23/105 | 21.9 | 11 / 21 / 24 | 27.3 | 1879 | 5946 |
| G03 | Following Gusts | 19/76 | 25.0 | 11 / 69 / 150 | 142.9 | 1877 | 5925 |
| G04 | For you Gusts | 17/117 | 14.5 | 8 / 21 / 57 | 119.9 | 1858 | 5954 |
| G05 | Back to Messages | 10/87 | 11.5 | 10 / 44 / 93 | 94.6 | 1891 | 5459 |
| N08 | Messages to Home after long route chain | 7/12 | 58.3 | 16 / 800 / 800 | 847.6 | 1954 | 5196 |
| H03 | Pull with five pending | 59/79 | 74.7 | 31 / 42 / 350 | 394.7 | 1915 | 3236 |
| H04 | Latest | 44/86 | 51.2 | 24 / 38 / 77 | 87.0 | 1890 | 2274 |
| H05 | Following | 48/64 | 75.0 | 31 / 42 / 53 | 63.3 | 1883 | 5223 |
| H06 | For you from Following | 20/22 | 90.9 | 40 / 250 / 300 | 305.2 | 1951 | 6972 |
| F01 | Seven up-flings | 141/187 | 75.4 | 32 / 61 / 129 | 57.7 | 2066 | 7141 |
| F02 | Twelve up-flings | 220/253 | 87.0 | 38 / 53 / 150 | 201.1 | 2134 | 7928 |
| F03 | Six alternating flings | 126/163 | 77.3 | 32 / 48 / 69 | 63.3 | 2117 | 7916 |
| F04 | Deep six-post pill | 56/66 | 84.8 | 25 / 31 / 38 | 41.0 | 2155 | 10208 |
| B01 | Restart 1 early | 8/122 | 6.6 | 23 / 34 / 77 | 64.2 | 357 | 681 |
| B01L | Restart 1 cumulative | 86/374 | 23.0 | 19 / 34 / 77 | 58.6 | 639 | 3075 |
| B02 | Restart 2 early | 2/96 | 2.1 | 19 / 26 / 44 | 44.3 | 365 | 677 |
| B02L | Restart 2 cumulative | 90/353 | 25.5 | 17 / 31 / 61 | 63.8 | 656 | 3084 |
| B03 | Restart 3 early | 6/79 | 7.6 | 18 / 34 / 97 | 98.9 | 403 | 1339 |
| B03L | Restart 3 cumulative | 129/447 | 28.9 | 16 / 26 / 53 | 51.3 | 621 | 3063 |
| B04 | Long pull with 12 pending | 68/128 | 53.1 | 24 / 32 / 450 | 499.4 | 799 | 3231 |
| B05 | Small scroll past old lead | 62/120 | 51.7 | 18 / 31 / 40 | 43.0 | 762 | 3274 |
| B06 | Accept 13 pending | 40/80 | 50.0 | 20 / 36 / 300 | 317.2 | 827 | 3192 |
| X01 | Spotlight open | 22/26 | 84.6 | 28 / 109 / 117 | 109.5 | 904 | 3307 |
| X02 | Spotlight Back | 17/20 | 85.0 | 31 / 109 / 109 | 110.6 | 919 | 3197 |
| X03 | Post area opens media gallery | 14/45 | 31.1 | 15 / 53 / 150 | 172.0 | 933 | 2211 |
| X04 | Gallery Back | 6/9 | 66.7 | 38 / 300 / 300 | 314.5 | 930 | 3266 |
| R01 | Bookmarks | 6/86 | 7.0 | 21 / 65 / 150 | 144.2 | 957 | 3283 |
| R02 | History loading state | 3/93 | 3.2 | 9 / 34 / 57 | 60.2 | 1085 | 3407 |
| R03 | Hacker News via World Tech | 7/78 | 9.0 | 23 / 53 / 81 | 84.5 | 1254 | 5163 |
| R04 | Hashtag timeline | 5/97 | 5.2 | 15 / 44 / 81 | 80.2 | 1317 | 5881 |
| R05 | Own profile first open | 4/92 | 4.3 | 11 / 19 / 89 | 90.2 | 1421 | 6529 |
| R06 | Followers | 4/101 | 4.0 | 18 / 32 / 65 | 65.1 | 1587 | 7325 |
| R07 | Following list | 18/55 | 32.7 | 17 / 44 / 57 | 60.2 | 1623 | 7537 |
| P01 | Reopen own profile | 6/23 | 26.1 | 29 / 73 / 97 | 99.7 | 1603 | 8161 |
| P02 | Profile Gusts | 3/64 | 4.7 | 9 / 14 / 28 | 26.1 | 1591 | 7718 |
| P03 | Profile Responses | 5/105 | 4.8 | 10 / 21 / 121 | 132.5 | 1678 | 8198 |
| P04 | Profile Eddies | 7/126 | 5.6 | 9 / 14 / 22 | 99.1 | 1633 | 8059 |
| P05 | Profile Amplified | 3/134 | 2.2 | 10 / 13 / 27 | 97.8 | 1664 | 8083 |
| P06 | Profile Media | 13/99 | 13.1 | 9 / 16 / 34 | 34.7 | 1727 | 7833 |
| P07 | Profile Posts | 19/53 | 35.8 | 12 / 28 / 300 | 338.0 | 1812 | 9296 |
| R08 | External following Bluesky | 6/49 | 12.2 | 32 / 65 / 109 | 109.9 | 1760 | 9438 |
| R09 | External following Mastodon | 1/42 | 2.4 | 22 / 36 / 69 | 72.0 | 1737 | 9342 |
| R10 | Support | 1/19 | 5.3 | 25 / 36 / 36 | 38.3 | 1791 | 9410 |
| R11 | About | 4/82 | 4.9 | 8 / 32 / 81 | 89.6 | 1932 | 9446 |
| R12 | Privacy document | 2/107 | 1.9 | 22 / 34 / 36 | 41.7 | 2035 | 9478 |
| R13 | Terms document | 4/169 | 2.4 | 24 / 34 / 44 | 61.6 | 2047 | 9514 |
| R14 | Coming Soon | 6/22 | 27.3 | 38 / 200 / 350 | 370.3 | 1874 | 9535 |
| R15 | Back Home via replacement | 23/92 | 25.0 | 20 / 31 / 129 | 131.6 | 1872 | 10084 |
| L01 | Bookmarks revisit after stacked routes | 7/17 | 41.2 | 26 / 550 / 550 | 559.7 | 2028 | 12975 |
| L02 | Bookmark stats and history | 12/12 | 100.0 | 44 / 125 / 125 | 155.1 | 2105 | 12812 |
| L03 | Close bookmark sidebar | 8/10 | 80.0 | 57 / 117 / 117 | 125.8 | 2079 | 12470 |
| L04 | Bookmark Gusts | 2/33 | 6.1 | 9 / 16 / 22 | 22.5 | 2058 | 11505 |
| L05 | Bookmark Lemmy | 2/41 | 4.9 | 11 / 14 / 29 | 26.5 | 2066 | 11503 |
| L06 | Bookmark Fleets | 5/14 | 35.7 | 17 / 85 / 85 | 95.2 | 2113 | 12470 |
| L07 | External following revisit | 6/44 | 13.6 | 24 / 46 / 69 | 68.3 | 2112 | 12608 |
| L08 | Bluesky profile | 12/103 | 11.7 | 9 / 44 / 57 | 70.1 | 2126 | 12787 |
| L09 | Community detail deep link | 12/82 | 14.6 | 8 / 32 / 73 | 73.4 | 2218 | 14244 |
| L10 | Community detail sidebar | 17/26 | 65.4 | 29 / 85 / 101 | 120.5 | 2145 | 14416 |
| L11 | Close detail sidebar | 6/14 | 42.9 | 48 / 73 / 73 | 106.7 | 2131 | 14244 |
| T01 | Community post Eddies | 2/83 | 2.4 | 12 / 20 / 36 | 44.1 | 2139 | 14284 |
| T02 | Back to external profile | 3/11 | 27.3 | 29 / 129 / 129 | 132.3 | 2137 | 13893 |
| V01 | Home via root link | 4/39 | 10.3 | 18 / 121 / 150 | 195.7 | 2194 | 14119 |
| Z01 | Recorded restart 4 | 35/176 | 19.9 | 18 / 30 / 40 | 35.2 | 393 | 624 |
| Z02 | Small scroll with 13 pending | 60/120 | 50.0 | 17 / 32 / 36 | 48.1 | 687 | 3102 |
| Z03 | Shallow 13-post pill | 48/80 | 60.0 | 16 / 22 / 23 | 26.0 | 744 | 5185 |
| Z04 | Ten up-flings | 195/328 | 59.5 | 19 / 34 / 61 | 200.1 | 1022 | 3511 |
| Z05 | Twelve up-flings | 246/383 | 64.2 | 24 / 44 / 65 | 40.2 | 1109 | 3999 |
| Z06 | Six alternating flings | 147/209 | 70.3 | 24 / 57 / 81 | 81.8 | 1160 | 4385 |
| Z07 | Dock reselect after deep scroll | 115/192 | 59.9 | 30 / 150 / 300 | 334.4 | 1188 | 3975 |
| V02 | Home to Explore People | 23/86 | 26.7 | 10 / 46 / 150 | 197.7 | 1144 | 2935 |
| V03 | Explore For you | 10/164 | 6.1 | 12 / 29 / 97 | 85.5 | 1271 | 4271 |
| Z08 | Explore up | 49/204 | 24.0 | 24 / 36 / 42 | 58.3 | 1431 | 4523 |
| Z09 | Reverse and hold 1 | 100/247 | 40.5 | 25 / 32 / 36 | 44.6 | 1525 | 4523 |
| Z10 | Reverse and hold 2 | 107/262 | 40.8 | 23 / 31 / 34 | 44.8 | 1533 | 4523 |
| Z11 | Return to top | 69/154 | 44.8 | 24 / 34 / 101 | 110.9 | 1625 | 4744 |
| Z12 | Long pull | 108/194 | 55.7 | 25 / 32 / 34 | 44.1 | 1600 | 4744 |
| V04 | Explore to Home | 25/74 | 33.8 | 26 / 32 / 800 | 820.9 | 1635 | 5385 |
| V05 | Home to Explore | 18/86 | 20.9 | 11 / 53 / 200 | 212.6 | 1599 | 2987 |
| V06 | Explore to Home | 8/118 | 6.8 | 13 / 38 / 121 | 455.5 | 1614 | 4391 |
| V07 | Home to World | 22/96 | 22.9 | 9 / 53 / 150 | 180.5 | 1612 | 2866 |
| V08 | World All reselect | 3/44 | 6.8 | 7 / 25 / 53 | 53.8 | 1469 | 3299 |
| V09 | World to Home | 10/12 | 83.3 | 42 / 350 / 350 | 393.2 | 1550 | 4190 |
| V10 | Open discovery menu | 21/39 | 53.8 | 17 / 73 / 93 | 73.3 | 1556 | 4003 |
| V11 | Choose Trending | 41/102 | 40.2 | 22 / 34 / 85 | 101.2 | 1569 | 3195 |
| V12 | Reopen discovery menu | 25/44 | 56.8 | 24 / 48 / 300 | 335.6 | 1684 | 4790 |
| V13 | Choose For you | 18/34 | 52.9 | 13 / 450 / 450 | 478.1 | 1651 | 5409 |
| F06 | Seventeen up-flings | 322/472 | 68.2 | 22 / 46 / 73 | 42.1 | 1573 | 5818 |
| Z13 | Deep one-post pill | 56/69 | 81.2 | 18 / 24 / 26 | 29.4 | 1592 | 8053 |
| V14 | Home to Explore | 17/64 | 26.6 | 11 / 53 / 200 | 228.1 | 1691 | 4975 |
| Z14 | Dense reversal and hold 1 | 222/368 | 60.3 | 29 / 40 / 46 | 59.0 | 1999 | 6044 |
| Z15 | Dense reversal and hold 2 | 284/369 | 77.0 | 32 / 46 / 53 | 76.7 | 1979 | 6087 |
| V15 | Pan back toward top | 21/128 | 16.4 | 26 / 46 / 150 | 155.0 | 2026 | 6487 |
| V16 | Explore to Home | 43/139 | 30.9 | 23 / 32 / 40 | 42.1 | 2012 | 8139 |

## Implementation and verification plan

### Build a common trace first

Use a profiling build with production optimization and the same account class, content policy, network and display. Start the clock at process entry for launches and at touch-down for interactions. Keep monotonic timestamps, a random run identifier, route instance, feed generation, selected tab, active/focused state, motion state, pending counts by source, outcome and approximate scroll depth. Use run-local opaque row identifiers to compare order. Never record actual content, authors, messages, access tokens, URLs with query strings or reusable user identifiers. Sample high-frequency values in a bounded in-memory ring and flush after the interaction.

| Span | Required markers | What a bad trace would mean |
| --- | --- | --- |
| Opening | process start, session resolved, policy ready, cache read, preview exposed, each source start/end, provisional order, final order, first visible native/live row, reader interaction | New data ready before final order but older row remains suggests admission or ordering. A late request start points to startup dependencies. |
| Pill | queued, mounted, visible rect, press-in, release, pending tail, accept start/end, commit, first scroll, first target row visible, stable | Visible acknowledgement late points to event handling or admission. Prompt acknowledgement and late arrival points to travel, measuring or fill. |
| Render coverage | viewport, first/last cell bounds, total rows, expected coverage, clipping, active recycler types, image state, rolling blank interval | Distinguishes no data, delayed mount, content hidden despite layout, empty media and a legitimate tail skeleton. |
| Gestures | gesture generation, screen/local positions, offset, velocity, motion phase, hide baseline, pull baseline, trigger, cancellation, final state | An offset reversal without matching input implicates a moving ancestor, layout correction or stale momentum. |
| Navigation and drawer | press, dispatch, visible movement, focus, first layout, first populated body, first accepted input, transition end, cleanup and late frame | A visible destination may still be unresponsive. Separate transition smoothness, content readiness and post-transition cleanup. |
| Resource lifecycle | viewer-safe scope, request type, cache hit, decoder start/stop, editor mount, image size class, response family, peak and settled PSS, active views | Counts that rise after returning to the same shallow route need owner-level inspection. |

### Repeatable comparison

1. Pin the exact build ID, runtime update, screen refresh mode, network class, thermal state, device size, font scale, account fixture and content mix. Use the existing APK baseline and candidate on the same physical phone. Use a seed account for mutations. Alternate build order across trials. Test normal app use first, then a controlled feed with fixed heights, delayed images, one slow source and deterministic cursors.
2. Separate stopped process with retained data, first install with empty app data on a test device, background resume, Home reselect, root replacement and Back. Run at least ten comparable trials of each critical path for triage. Use thirty or more per build for release comparisons, report the denominator and distribution, and mark results with too few observations. Capture instrumented and recorder-off runs separately. Verify visual coverage using presentation timestamps. Compare gestures at the same depth and selected tab.
3. Keep the controller out of the critical path once it delivers input. Wait through stable target plus five seconds of trailing trace before accessibility collection or memory dumps. Preserve the slowest and median trace and the cause classification of each gap. Report input-to-feedback and input-to-content separately. With live data, record whether a current eligible batch actually existed.
4. Re-run connected and offline, with recovery, expired head, one failed source, blocked media, 404 art, muted autoplay, reduced motion, dark/light themes, large text, narrow phone and tablet, keyboard visible and low-memory restoration. Include a lower-tier Android and an iOS physical device before generalizing. Those environments were not measured in this audit.

### Existing tests and missing assertions

The focused Bun run passed **113 tests in 10 files, 437 assertions**. The files were `use-pull-to-refresh.test.tsx`, `app-resume.test.ts`, `startup.test.ts`, `explore-navigation.test.ts`, `header-visibility.test.ts`, `bluesky-feed.test.ts`, `feed-return.test.ts`, `home-pull.test.ts`, `feed-store.test.ts` and `dock-navigation.test.ts`. These are logic checks. They cannot establish that a rendered viewport is filled. Run them from `apps/mobile` with Bun.

- Add an opening fixture to `mixed-feed-rows.test.ts` and the existing feed store tests. Resolve each source in both orders with fresh, stale and disjoint IDs. Interleave a layout-only zero offset, a real drag and a switch of viewer. Ensure the untouched order matches an atomic mix and the engaged reader keeps their anchor.
- Split the slow-preview expectation in `bluesky-feed.test.ts` and the long-distance expectation in `feed-return.test.ts` according to the new behavior. Keep increasing-distance, reduced-motion and cancellation coverage. Replace any assumption that visiting every intermediate viewport is necessary with an assertion about the destination and perceived continuity.
- Add motion tests for old momentum-end during a new drag, layout correction while idle, hold jitter after reveal, Android crossing the top, cancellation after acceptance and a second batch arriving while the first is traveling. Test the exact dense input path from Z14/Z15.
- Extend the existing mobile smoke coverage under `apps/mobile/scripts/smoke`, especially native startup, feed resume, feed tabs, feed navigation, native performance, Explore video, Gust paging, community Explore, profile layout, settings performance and chat keyboard. Require timed visual evidence in addition to final tree assertions. This audit used the bound phone controller and did not run those device scripts.
- If implementation changes feed delivery, ranking, service boundaries, deployment or messaging, follow the architecture maintenance instructions in the same implementation change. This report itself changes none of those systems.

The workspace checks `bun run check` and `bun run check-types` passed in an isolated source copy, including all 16 type-check tasks and the Rust checks. The copy kept automatic formatting and lint fixes away from the working tree. These checks do not exercise the installed binary.

## Final checklist

Suggested order is evidence → correctness → motion → resource lifetime → regression. The following numerical targets are proposed engineering goals for this device and fixture, not pre-existing service promises. Compare absolute values and the same-device baseline. Treat a low sample count as inconclusive.

### P0 · Opening and unread content

- [ ] Add monotonic process, source, interaction, first-pixel and stable-head markers. Eliminate false 0 ms and capped inactive-neighbor readings from the startup metric.
- [ ] Reproduce the A/B plus 18-remote fixture in both arrival orders before changing code. Verify the provisional order cannot freeze older rows above eligible recent rows on an untouched launch.
- [ ] Admit a late opening head automatically when still eligible. Preserve a real reader anchor, active editor, account isolation, exclusions and offline preview. Verify cold, foreground, root replacement and late policy paths.
- [ ] Make the pill and loader visible and tappable at zero offset, with the composer open/closed, during a partial header slide and with two Following pills. No invisible input interception.
- [ ] Resolve overlapping tail/head reads, repeated taps, failed tail, refresh and blur without lost IDs, duplicate posts, duplicate impressions or a stuck pending indicator.
- [ ] Record 30 untouched openings with current eligible rows available. Require zero stale heads left behind a manual action after the live batch settles. Target first live row within 250 ms of eligibility and local acceptance acknowledgement within 100 ms at p95.
- [ ] Verify ranked unseen wording versus chronological Latest and confirm a 32m post above a 7m one is intentional on the ranked feed.

### P0 · Blank feed and choppy transitions

- [ ] Add a viewport coverage assertion and classify full gaps, partial gaps, loading footers and missing art separately. Replay Z07 and Z13 on captured fixtures.
- [ ] Bound long returns, prepare the destination, restore normal anchoring on completion or cancel, and test depth at 1/10/30/60 screens. Require zero empty presented frames over loaded content. Target a stable local destination within 500 ms at p95, independent of depth.
- [ ] Exercise the seven-, twelve- and seventeen-fling cases plus reversal, active media, refresh, pagination, filtering and backfill. Remove repeated long footer waits when the next page is already available.
- [ ] Trace the N08/V04/V16 Home return through the five-second tail. Remove synchronous remount, render submission or route teardown bursts. Keep draft and scroll memory intact. Verify actual target interaction, not only selected state.
- [ ] Repeat the dock and Back matrix with and without recording. Target p95 touch-to-first-visual-response under 100 ms, no transition frame over 100 ms and under 5% deadline misses in sustained motion at each refresh mode. List any exceptions by route.
- [ ] Exercise pager handoff and cancellation, header visibility after reselect, source menus, deep links and Back during the animation. No empty adjacent page or double transition.

### P0/P1 · Gestures and panels

- [ ] Reproduce the supplied Explore clip, simple control and two dense holds. Stop unintended header/dock toggles and status-bar overlap. Verify zero flips during the stable portion after the intended reveal.
- [ ] Audit the scroll parent and pull transform on Explore For you/Gusts/People, World, active Hacker News surface, directory, community, Lemmy, profile, external profile and Home. Maintain fixed hit targets and correct bottom inset.
- [ ] Distinguish refresh, reveal previous, newest, cancellation, already-busy and retry in both UI and log. Check short/long drag from top and a single drag reaching top from mid-list. Require one expected action per gesture.
- [ ] Compare right, left, World, bookmark, directory and community drawers with a cheap shell and staged content. Measure first open and warm reopen, swipe and Back, interruptions and hidden focus. Preserve the profile drawer's responsiveness.
- [ ] Require first visible movement within 100 ms at p95, a usable close target throughout and no hidden drawer intercepting touches. Reject any speedup that produces uncontrolled texture or view growth.

### P1/P2 · Remaining surfaces and release evidence

- [ ] Verify Search open/close, scoped queries, keyboard, empty/error, rapid typing and dismissal. Check all six Settings tabs, search targeting, keyboard-safe fields, interrupted transitions and drafts.
- [ ] Verify profile tabs, badges, followers, following, bookmark tabs, populated history, hashtags, network collections, federated redirects, each World category and article return.
- [ ] Check native and external post detail, replies, Eddies, gallery, video ownership, Gusts paging, seek, captions, media fallback, expired content and navigation back to the original card.
- [ ] Use a test account for private message threads, joins, notifications, channels, nested threads, read state, composer submission, uploads, camera permissions, community creation and all authenticated mutations. Avoid modifying the live account during benchmarking.
- [ ] Validate signup, guest, verification, help, reset, session expiry, deletion-status error, legal, unsupported and unknown routes. Include offline recovery and Back. Fix the Dens singular label and validate TalkBack focus confinement.
- [ ] Compare equal-depth memory loops, decoder shutdown, WebView retention, image status counts and post-idle plateau. Investigate retained growth above 10% of warmed baseline after ten equivalent loops and 30 s idle. Verify no regression on a lower-memory device.
- [ ] Run focused unit and integration tests, full workspace checks and physical-device regression runs. Publish before/after distributions, build IDs, sanitized traces, blank durations, skipped-frame logs, worst cases and remaining test gaps. Keep user content out of the evidence bundle.
