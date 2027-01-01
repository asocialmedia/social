# Native Home rendering follow-up

[Latest Android retest](continuity.md) covers duplicate arrivals, the composer overlap, RSS dividers, live pill blur and placement after a pull.

## Scope and reproduction

This pass follows the [first physical audit](implementation.md). It covers mixed signed-in For you on the same physical realme RMX5030 running Android 16. Measurements use an ARM64 release build of the isolated ASM Performance package with opt-in timing events. The main installation and its storage were left alone. These are process relaunches with persistent app storage, not fresh installs. No local iOS toolchain was available.

[Android frame and memory counters](after/renderer-actions.csv) cover each input and about 1.55 seconds afterward. Each row starts with a reset of the app's frame counters. The rows labelled idle are separate inactive observations without memory samples. The earlier P sample used about 1.25 seconds of settling. PSS and RSS are in KiB. [App events](after/renderer-events.csv) use milliseconds from the first captured event for each trace. Each drag trace covers both the short and deliberate pulls. A release marker is emitted after the gesture worklet finishes, so use the drag-end event for the interval from finger lift. A layout or placement event records a React or recycler milestone. It does not establish that the display scanned out the frame or that a remote image finished loading.

The phone received an unrelated notification during R00. I dismissed its overlay before the controlled pulls. Unscripted interactions following Q00 are excluded. Recordings were local and temporary. No post text, identifiers, captures, session data or credentials are included.

## What changed

- Home starts the personalized read and a scoped Latest check together. The optional result can add up to three fresher items with a maximum grace period of 120 ms after ranking. Ranked cursors survive. Scope, block and content filters apply before display. Following, Explore, guest sessions, pagination, explicit refresh and single-source feeds do not pay for that second read.
- On an untouched opening, the first 20 rows compete for a single lead position. Whole reply chains move together. A quoted original or parent can be much older than the post commenting on it. A timestamp from the outer post alone gave a false indication of freshness in R00. S measures the visible original and excludes unresolved parents from promotion.
- Recent preview eligibility shrank from a day to 90 seconds for the 350 ms fast path. The slower fallback remains available after 2.5 seconds. Offline and failed reads can use scoped saved data. A touched preview keeps its place, and later probes queue items even at offset zero.
- The native view moves one timeline and clips one measured incoming strip or jump target. It does not allocate a bitmap of the feed. FlashList still recycles live cards, handles accessibility and reports visibility. Hidden previews do not count as impressions. At most three preview cards mount. Existing binaries without the module keep the portable transforms.
- Android settles measured pulls on the gesture thread. Reversal or cancellation leaves the queue untouched. At zero offset accepting posts no longer collapses and immediately recreates the recycler window. Android retains a translucent pill without a live capture of the feed underneath it. UIKit supplies bounce, and iOS retains the blur.
- The active head uses 1.25 viewport heights of draw distance capped at 1,600 dp. Below the head the longer fling buffer returns. Hidden tabs no longer pulse their skeletons. Focusing the editor protects the opening, and blur restores pull eligibility.

## Build history and observations

| Build | ARM64 APK SHA-256 prefix | What the run established |
| --- | --- | --- |
| Q | d4b95a58453c1f4e | Native clipping and drag worked on hardware. A short pull kept five, the next admitted two, and a subsequent arrival raised three to four. A tap placed the requested row at zero in 810 ms. |
| R | cc9867cb3ecc1ef2 | Smaller head window, memoized pending rows and static neighbour skeletons. A 13-item short pull kept all 13. A deliberate pull admitted one, then a tap admitted the other 12. Both matched at zero. |
| S | 8aec5e0657334e35 | Measures the visible parent, tests quote ordering, and adds a temporary hardware layer for an Android pull. It is skipped on low-RAM devices and above 4,194,304 pixels. The layer is released at rest or detachment. |

Q00 settled in 3,690 ms. R00 exposed a preview and settled in 6,947 ms. In R00 the wrapper timestamp indicated 64 seconds while the original actually displayed above the commentary was about six hours old. This was visible in the top card on the physical screen. The new regression tests include that shape, an unresolved quoted URI and an ASM response parent. A card can still be old when every eligible candidate is old.

In the R trials, the short and deliberate gestures started with the same queue size as P. Drag end to the requested row at offset zero was 457 ms in R02 and 671 ms in P02. R03 placed all 12 in 750 ms. The previous P03 committed at 1,196 ms and the placement marker arrived at 1,987 ms. P waited for a separate return animation state. The at-head path now skips it, so compare the commit marker separately. The jump preview was visible before final reconciliation in the recording. R03 still had a severe 350 ms Android p95 and 25 missed frames out of 31. Static hidden tabs reduce the number of otherwise idle frames. Percentages alone can obscure slow individual frames.

## Android gesture run before partial pulls

The same inputs as the original audit used a 110 px downward pan over 620 ms followed by 901 px over 1,420 ms, a tap on the visible pill, 17 flings, a reverse gesture and a Home dock reselect. Network arrivals and media vary between runs. The gestures ran against live content and the samples are descriptive.

| Action | P reference | S build | Interpretation |
| --- | --- | --- | --- |
| Short pull | 101/148 janky, p95 42 ms | 37/63 janky, p95 32 ms | No admission in either run. S started at 13 and an independent probe added one after release. |
| Deliberate pull | 152/185 janky, p95 42 ms | 65/135 janky, p95 26 ms | S admitted one of 14 and kept 13 held. Drag end to matched placement fell from 671 to 351 ms. Time from admission to placement was 236 ms. |
| Pill at zero | 53/90 janky, p95 44 ms | 14/23 janky, p95 200 ms | S accepted 13 and committed in 423 ms. The first row matched at offset zero and the queue reached zero after 472 ms. Worst frames still interrupt the handoff. |
| 17 flings | 403/597 janky, p95 53 ms | 316/523 janky, p95 53 ms | No p95 improvement. S04 reached 1,024,071 KiB PSS and recorded 177 slow bitmap uploads. |
| Reverse | 62/144 janky, p95 42 ms | 60/82 janky, p95 36 ms | The missed-frame share increased. |
| Home reselect | 1,477 ms return, p95 53 ms | 1,097 ms return, p95 450 ms | S returned from 31,153 dp. The first sampled index-zero layout was at 630 ms. A long stall remains. |

The first S pull settled with 1,730 native views and 553,223 KiB PSS after the deliberate release, versus 2,134 views and 798,724 KiB in P02. The sampled median of the Android sync queue interval in the retained frame records was 6.97 ms in R02 and 0.62 ms in S02. This is consistent with less work in the drawing pipeline during the drag. The content and workloads differed, so this does not establish the isolated impact of one change.

## Coverage during motion

Each scrcpy recording was sampled in presentation order at 145 by 320 grayscale. Within columns 6 through 138 and rows 67 through 286, a frame was flagged if fewer than 0.5% of pixels were below 222. This light-theme check detects a near-white body. It can miss partial holes, skeletons, frozen content and missing individual images. The numerical tests complement visual inspection of the reveal and tap sequence.

| Recording | Frames | Near-white bodies | Minimum dark-pixel share |
| --- | ---: | ---: | ---: |
| Q pulls | 438 | 0 | 14.30% |
| Q tap | 207 | 0 | 12.94% |
| R pulls | 224 | 0 | 18.11% |
| R tap | 76 | 0 | 7.58% |
| R 12 flings and reverse | 463 | 0 | 2.53% |
| R return | 75 | 0 | 9.29% |
| S pulls | 221 | 0 | 8.68% |
| S tap | 71 | 0 | 9.08% |
| S 17 flings and reverse | 553 | 0 | 0.95% |
| S return | 68 | 0 | 10.85% |

## Opening consistency

| Launch | Focus to settled layout | First visible age at layout | Added by Latest | Saved preview painted |
| --- | ---: | ---: | ---: | --- |
| S00 | 4,089 ms | 13 s | 0 | No |
| S07 | 3,589 ms | 55 s | 3 | No |
| S08 | 3,284 ms | 68 s | 3 | No |
| S09 | 3,163 ms | 6 s | 0 | No |

The median was 3,436.5 ms across these four relaunches. The earlier K sample had a median of 4,191 ms across 30 relaunches with provisional first layouts. These are unequal samples on a changing live feed. This measures time after Home focus rather than total startup. It does not prove a particular speedup on another network. A saved preview remains possible on slow or failed requests. No S trial logged automatic admission on startup.

A second case surfaced in S03. The ranked queue included an old visible original ahead of fresher unseen cards. The next revision keeps the set intact and moves the freshest dated external lead to the front of the held queue when a new probe arrives. The short preview timer also checks the original's timestamp. This affects signed-in mixed For you. It does not convert the full feed to Latest. Pulling still approaches the queue from the neighbour nearest to the current post.

## Scrolling into a tall unseen post

The short-drag rule and full-card snap did different jobs. The 64 dp threshold decided whether to admit a card. After crossing it, the old gesture then forced the rest of that card onscreen in 110 ms. This made a large image jump even when the user's finger slowed to a stop. The admission threshold remains, but the Android landing now takes account of distance and release velocity.

- The foreground worklet tracks measured neighbours from the current post outwards. Crossing a threshold authorizes that row. A reversal can reduce the selection before release.
- A slow pull can stop inside a post. Positive momentum projects up to 85 ms of velocity, capped at 124 dp. It cannot cross a threshold the finger did not reach. A remaining edge under 16 dp settles flush. A cancelled or sub-threshold gesture returns without an admission.
- For a partial landing, the difference between admitted height and exposed height is the offset to preserve. The list layout effect requests that exact offset when it sees the accepted lead. The Android view must retire its temporary translation as the real card takes over. The composer remains pinned through this offset. A new touch cancels pending placement. Subsequent scroll gestures use the real list position.
- The count drops for admitted cards, including a partially exposed card that crossed the threshold. The next pull first traverses its remaining height. Only distance beyond the top can expose another held item. The pill explicitly jumps to the newest destination. iOS and older binaries still use a full-card settlement.

For motion checks, I decoded the local device recording to 290 by 640 grayscale. I tracked the original card's left edge using the first frame as a template, columns 6–65 and rows 204–241 sampled every other pixel. The vertical search selected the lowest mean absolute pixel error. Matches with mean error of 9 or more were discarded. Steps were measured over intervals shorter than 80 ms once the card had travelled at least 80 tracking pixels. This checks the continuity of the old card rather than whether the general area contains nonwhite pixels. Distances are in the downsampled recording, not physical panel pixels or dp.

In S, near the end of the 901 px pull, the original card advanced from 200 to 205 tracking pixels and then jumped to 236 and 295. That last step was 59 pixels in 8.3 ms of capture time. The card then left the search region. These timestamps are recorded samples, not a panel refresh measurement.

**Rejected prototype U.** The first pre-draw placement attempt computed the right amount but failed to apply it. U02 requested 545 dp after exposing 314 dp of an 859 dp card. U03 requested 141 dp. Both stayed at zero. The recording confirmed that the original jumped completely out of the viewport. U02's p95 of 29 ms therefore could not qualify that build. U traces are retained as negative evidence. The correction issues the list's nonanimated scroll command from the layout effect that sees the newly admitted row at the front, before clearing the measured strip. A touch, scope change or unmatched ID invalidates pending placement.

**Rejected prototype V.** FlashList reported the correct 546, 107 and 349 dp offsets for V02, V05 and V06. Tracking the original card showed a different failure. During V05 and V06 it moved an extra 106 and 126 tracking pixels before returning. Those displacements exactly matched the already accepted strip at the recording scale. The next preview inherited the previous translation for roughly a tenth of a second, so checking the eventual offset was insufficient. V03 began on the floating pill and produced no scroll event. V04 began on the card and traversed the existing offset. V05 and V06 then crossed the edge from partial positions.

**Prototype W.** Clearing the translation on a new lead and skipping one draw looked promising in W02. The whole 264 dp card appeared, and tracking matched all 238 frames in the two-pull sequence. Android reported 59 of 139 janky frames and p95 of 25 ms. W03 disproved the fix. A 378 px pull exposed 132 dp of a 535 dp card. The list settled at the requested 402 dp, yet the original card moved from 90 to 180 tracking pixels in 16 ms. It was still at 180 at 3.290 s and returned to 90 by 3.374 s. A single skipped frame could not cover the interval. The [frame-by-frame positions](after/renderer-motion.csv) include rejected matches with an accepted flag of zero. Treat a jump across rejected frames as inconclusive.

**Rejected prototype Y.** Watching for a positive native scroll offset made Y03 work when the drag began on the floating pill. The finger travelled 1,030 px from that control, first covering the existing offset, then exposing 132 dp of another 623 dp post. All 124 tracking samples matched and both the expected and actual offset were 490 dp. The count fell from 13 to 12. Y04 used up the remaining distance and reversed a small peek without accepting anything. Y05 exposed a failure when starting on content. The visible position fell from 13 tracking pixels to 1 and stayed near zero before jumping to 90. The final offset of 210 dp and the absence of a white screen hid that regression in the counters. Y02 showed a similar issue. The queue grew from 13 to 14 during the gesture and returned to 13 on admission.

The next revision checks the identity of the keyed native view touching the reader at draw time. This costs one child lookup while the preview is visible. It does not traverse cards or suppress a draw. Once that view changes, the old travel value must no longer position the new neighbour. This also avoids relying on the timing of a scroll event during a drag. The gesture worklet handles intermediate movement locally. It can continue from the floating button by scrolling through the remaining height of the already admitted post first.

## Reproduction for the next Android run

1. Use the isolated ARM64 release, sign into mixed For you and enable the build-time mobile trace switch. Relaunch without clearing storage. Record focus, first layout, preview state, age, settled layout and any freshness race. Confirm the native renderer and partial pull flags. Let the queue populate without touching the list.
2. At the top, pan down by 110 physical pixels over 620 ms. This should move back to zero without consuming a card. Then pull down by 901 physical pixels over 1,420 ms. For a tall card, the offset should equal the admitted height minus exposed distance plus the positive native offset to within rounding. For a short card the offset can be zero. Compare the accepted row and the remaining count. New arrivals can increase the count independently.
3. Use a shorter pull of about 378 physical pixels over 870 ms at the edge. Record the last stable frame before release, every intermediate frame and the settled frame. Match a distinctive patch on the old post. Reject doubled movement, a whole-card snap, an empty body or a correction after a new touch even when the final offset is perfect.
4. Start the next drag on the pill, then on ordinary content. Only motion beyond zero can reach another post. A stationary tap should consume the remaining queue and put its destination at zero. Compare time to first visible response separately from time to admission and final layout.
5. Reset Android frame counters per action. Collect missed deadlines, slow draw commands, uploads, memory, view counts and frame percentiles, with identical settling windows. Compare on matched content where possible. Use the same refresh mode and a second run without the recorder to estimate capture overhead. Sanitize traces and remove raw recordings.

The APK hash prefixes for U, V, W and Y were `0681dcfb68781cde`, `dc4304730ac3a054`, `02c74d3a77b0f935` and `22a88fed5612e8fa`. X compiled but was superseded before installation.

## Simultaneous native scrolling

Z (`3fe1bac35aaccf55`) and AA (`983c155d51411c6a`) tested the row identity check with Android stretch enabled and disabled respectively. The paired AA gestures lost foreground focus and are excluded. The separate AA03 trial was in the foreground. These samples cannot establish a frame-time benefit from the overscroll setting. The Android build disables secondary stretch to keep the list and the custom preview on the same displacement.

- Z02 covered all 264 dp and left 13 queued. The original advanced no more than five tracking pixels per accepted interval past 80. All 227 frames matched. Android p95 was 24 ms and 62 of 133 frames missed their deadline.
- Z03 appeared to be a rounding issue. The native offset was 1 dp at release. A normal return to zero raced a planned 403 dp landing, and the post snapped fully open. Z00 also exposed the intended slow-network fallback. A 521-second-old saved preview painted before a 108-second-old live lead settled 5,341 ms after focus. The early 90-second eligibility check does not apply to the eventual offline fallback.
- AA03 reproduced the race with an 11 dp native offset. Tracking moved by 281 pixels in 17 ms. AB compiled with a 1 dp tolerance but was ruled out before installation. A tolerance would simply change which inputs trigger the race.
- The next revision assigns the measured release exclusive control of the list position. It records the native movement consumed during the same gesture. The target is admitted height minus exposed travel plus any positive native scroll already present. This preserves the original row position even when both the gesture and ScrollView moved it. A new touch invalidates the pending command. Normal reselect and pill returns keep their own behavior.

## AC physical release results

The installed AC test APK had hash prefix `608d107210440c53`. The first visible post was 87 seconds old. Home settled in 2,914 ms without a saved preview. The feed added one opening candidate from Latest. Thirteen later arrivals stayed in the pill until a deliberate gesture. Queue probes continued between tests, so each line compares the count at gesture start with the next committed count. Distances below are rounded independently. Landing means the actual FlashList offset sampled after the commit.

| Trial | Starting point and gesture | Outcome | Android janky frames | p95 |
| --- | --- | --- | ---: | ---: |
| AC01 | First card, 110 px | 13 held, no admission | 24/54 | 23 ms |
| AC02 | Content, 901 px | 13 to 12, 297 dp exposed, 10 dp consumed, 51 dp requested and observed | 64/149 | 28 ms |
| AC03 | On the pill, 580 px | 13 to 12, 150 dp exposed, 586 dp requested and observed | 50/102 | 36 ms |
| AC04 | Inside that card, 1,070 px | Remained within the card, 239 tracking pixels of movement, no admission marker | 42/88 | 26 ms |
| AC05 | Content across the edge, 1,130 px | 13 to 12, 163 dp exposed, 11 dp consumed, 480 dp requested and observed | 53/108 | 32 ms |
| AC06 | Content, 1,510 px | Traversed the remainder, peeked, returned with 12 held | 56/117 | 29 ms |
| AC07 | Same 378 px input as W03, Z03 and AA03 | 12 to 11, 131 dp exposed, 12 dp consumed, 383 dp requested and observed | 49/88 | 32 ms |
| AC08 | Tap with 383 dp remaining | 11 to zero, requested lead matched at zero, 583 ms to commit and 1,012 ms to placement | 60/96 | 31 ms |

The first deliberate pull went from 82.16% janky in P02 to 42.95% in AC02, p95 from 42 to 28 ms, and drag end to matched lead from 671 to 302 ms. The first row kept its measured position after reaching 194 tracking pixels. The earlier W03 doubled its displacement, and AA03 jumped by 281 tracking pixels. AC07 tracked all 120 frames and the largest positive step after reaching 80 was three. AC05 tracked all 134 frames and remained at 261 tracking pixels after the release. AC03 had a smaller one-frame correction from 136 to 147 and back to 136. This is still visible motion. AC04, AC05 and AC06 each had a different starting offset. No movement was inferred from the count alone.

The seven recordings from ACdrag through AC08 contained 1,005 samples and zero near-white bodies. The ACdrag template matched 191 of 229 frames. Do not infer perfect continuity from the rejected samples. AC02, AC03, AC05 and AC07 still had 99th percentiles of 105, 129, 150 and 150 ms. The handoff is more stable, but frame delivery remains uneven. AC08 exposed a separate delay. The app treated a partial landing as a deep return, skipped the ready preview, shrank the render window and waited for another frame to restore it. The follow-up uses the measured destination while still within the pulled post and commits its zero offset in the same layout effect.

## Final installed build AD

The ARM64 test release had SHA-256 prefix `5921341dafec7b24`. This is the isolated ASM Performance package. The live app was not upgraded. The first post was a playing video, 53 seconds old at first layout. Home focus to stable layout took 2,893 ms and no saved preview appeared. Fourteen unseen posts arrived while the initial post stayed in place.

| Action | Observed result | Janky frames | p95 | p99 |
| --- | --- | ---: | ---: | ---: |
| AD01 short pull | Kept 14. The native list reported 11 dp on release, so a cancelled peek can still leave a small native movement. | 22/53 | 32 ms | 48 ms |
| AD02 deliberate pull | 14 to 13. Measured 503 dp, exposed 297 dp, consumed 10 dp. Requested and observed 216 dp. | 71/137 | 29 ms | 121 ms |
| AD03 tap on partial post | 13 to zero. A separate later arrival brought the count back to one. The destination was 38 seconds old. | 20/33 | 350 ms | 400 ms |
| AD04 short deliberate pull | One remaining post, 875 dp tall. Exposed 132 dp and kept 754 dp including 11 dp consumed. Pill disappeared. | 50/92 | 29 ms | 150 ms |
| AD05 continue through that last post | A 1,200 px drag moved within the admitted card. Native drag ended at 359 dp. No additional reveal or refresh fired. | 60/108 | 28 ms | 30 ms |

AD02 tracked all 216 frames of the pair. Its largest late forward step was five tracking pixels, and the final position was 194. Drag end to the matching lead was 335 ms. AD04 tracked 121 of 125 samples and had a maximum late step of four. AD05 tracked all 140 samples. No near-white body appeared in the 561 samples across the four AD recordings. These results rule out the large displacement in the observed releases. They do not establish smooth delivery at the display refresh rate. In particular, AD02 still missed 51.82% of Android deadlines.

AD03 had a prepared jump card. The recording shows it replacing the old card, and the requested lead committed at 532 ms. The queue reached zero at 613 ms. AC08 took 583 ms to commit and 1,012 ms to report placement, but had 11 items and a different workload. The marker now runs before the zero-offset layout effect. Do not equate its 532 ms timestamp with completion of scrolling. At 1,304 ms, the UI-thread position was zero and the phone showed the full destination at the top. FlashList's last recorded offset still read 216. That counter is derived from the recycler's engaged item tracker. It is not a direct reading of the Android view. AD04 then started at the newly exposed head and landed correctly. The timestamp discrepancy and 350 ms tap p95 remain open. No claim of an instant interactive tap is justified.

The original problem involved both jumps and missed frames. The first is reproducible with a short pan even on runs with lower p95. Compare the trajectory and landing together before accepting a change. The second persists across live video, image-heavy cards and bulk admission. The next profiling pass should separate JavaScript commit work, Android view mounting, texture uploads and GPU draw time under identical content.

## Verification and release checklist

- [x] Run the mobile suite. All 2,435 tests in 390 files passed with 12,692 assertions.
- [x] Run workspace formatting and lint, Rust checks, all 16 type-check tasks and the architecture generator check.
- [x] Assemble an ARM64 release, install the separate test package and verify native renderer and partial-pull capability flags on hardware.
- [x] Check an untouched head, a short pull, a tall post, a repeated drag, a pull starting on the pill, a final single item, a later arrival and a direct tap from a partial post.
- [x] Compare recorded motion and native counters. Keep only numeric evidence and timing events. The linked CSVs contain 52 action windows, 419 events and 4,467 tracking samples spanning successful and rejected builds.
- [ ] Profile remaining partial-card corrections, including AC03's single-frame excursion. Repeat rapid lift and retouch, deliberate reversal and backgrounding during settlement on a fixed set of posts.
- [ ] Reduce the residual native movement on a cancelled peek. Verify that the first post, composer and counter return to the exact starting pixel without another command racing a new touch.
- [ ] Trace the direct tap through first interactive draw, including the stale recycler reading in AD03. Recheck impression accounting and pagination immediately after a partial-to-zero jump. Reduce long-tail stalls before signing off.
- [ ] Compare the deliberate pull with and without capture on identical content, including autoplay, tall photographs, nested quotes, mixed-source batches and slow image decoding. Check memory on low-RAM hardware.
- [ ] Extend coverage to dual Following pills, Latest, accessibility, reduced motion, a slow connection and offline fallback. Repeat a larger cold-launch series with timestamps for the visible original.
- [ ] Build and verify iOS separately. The physical evidence here applies to Android. UIKit and older clients still settle at a whole-card boundary. Re-run the [broader audit checklist](implementation.md#checks-and-release-checklist) before promoting the build.
