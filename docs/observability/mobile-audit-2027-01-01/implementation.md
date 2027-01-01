# Native performance changes and physical retest

[Latest Android retest](continuity.md) covers duplicate arrivals, the composer overlap, RSS dividers, live pill blur and placement after a pull.

1 January 2027 · Android 16 · realme RMX5030 · signed-in For you unless stated

The [original audit](README.md) covers 141 measurement windows and the route inventory. This addendum separates observed behavior from proposed release targets. The reader subsequently specified that waiting at the first post must leave it fixed. That requirement supersedes the original suggestion to accept a late opening batch automatically.

The [native renderer follow-up](native-renderer.md) covers later releases, including partial pull trajectories, opening freshness and the pill handoff.

## Result on build P

**The live reader stayed anchored and the final two fast-scroll runs had no detected blank frames. Frame pacing, full list commit time and cold loading still miss the release goals.** The evidence includes the failed attempts so a future change can be compared against the actual symptoms.

The [release-build trace](after/events.csv) for P01–P03 starts with 13 unseen posts. A short pull kept all 13. The next pull admitted one ID, leaving 12. The tap took the remaining 12 to zero. Both deliberate actions matched the requested first row at offset zero. The previous top card remained directly below the revealed one. [The two pulls](after/Preveal.csv) and [the tap](after/Ppill.csv) had no detected full gap in 439 and 238 samples respectively.

The [P03 title comparison](after/Pmatch.csv) first changed at 1.433300 s. At 1.500033 s the preview differed from the final region in 1.378% of pixels, down from 35.697% just after the initial change. That is a substantial response after 66.7 ms. It did **not** pass the predefined 1% match criterion until 3.235956 s, a delay of 1,802.7 ms. [Excluding the avatar column](after/Ptext.csv) left 1.604% difference during the preview. The JavaScript commit took 1,196 ms, the queue cleared after 1,303 ms and placement was confirmed after 1,987 ms. The next latency improvement should target the real card commit and input readiness.

| Final test | Distance before return | Coasts stopped | Full gaps in forward and reverse samples | Full gaps on return | Return time | Forward misses | Forward p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| P04–P06, 12 flings | 19,165 dp | 3 | [0 / 591](after/Pscroll.csv) | [0 / 232](after/Preturn.csv) | 1,377 ms | 257 / 463 | 42 ms |
| P07–P09, 17 flings | 29,788 dp | 2 | [0 / 759](after/Pscroll2.csv) | [0 / 208](after/Preturn2.csv) | 1,477 ms | 403 / 597 | 53 ms |

The four captures above total **1,790 samples**. The minimum reading-area content fraction for the twelve-fling clip was 0.6904%, close to the 0.5% cutoff. Partial gaps remain possible. Neither pair proves zero gaps for every mix of content or speed. Return p95 frame times were 48 and 53 ms, with individual retained frames near 460 ms. The 17-fling window reached 1,243,724 KB PSS and the subsequent return retained 1,212,442 KB. Compare repeated idle plateaus before assigning a leak. These two pairs also show why eliminating full gaps and reducing frame time need separate tests.

The first launch after installing P took 1,295 ms for the activity and 4,610 ms from focus to settled layout. See the [30-launch distribution](#startup-sample) for a larger sample from K. The diagnostics contain 119 action windows, 11,443 retained frame samples and 635 event rows across development builds.

## Reader controls

| Situation | Expected result | Verification |
| --- | --- | --- |
| Opening with a saved preview | Briefly prefer the first live mix. A recent scoped preview can bridge a slow opening. A touch, draft, restored position or offline state protects the reader. | Timed launches below. Unit cases cover both orders of the two native and 18 external fixture, older Latest backfill and a delayed live result after a touch. |
| An update arrives at rest | Keep the same live list. Update only the count and avatars. No grace period for automatically consuming arrivals. | I00 queued 15 external items and one World item. No admission preceded the first touch. G also held 16 until input. |
| Tiny pull or change of mind | Move the neighbouring preview with the finger and return it without accepting or refreshing. | I01 and G01 left 16 queued. The reverse path and a cancelled gesture also have hook tests. |
| Drag down at the top | Reveal the post adjacent to the reader. Cross multiple measured cards to take more in one drag. | I02 went from 16 to 15. I13 went from 15 to 14. Both placed the requested row first, at offset zero. The two clips contained 710 frames with no detected blank reading area. |
| Tap the pill | Show the measured destination immediately at the top and merge the remainder locally. At depth, prepare row zero directly. | I03 accepted the remaining 14, logged a matching post at zero and removed the pill. The full list still took time to reconcile. |
| Pull after catching up | Perform one refresh, without also consuming a queued batch. | I04 logged one refresh and returned to source success 724 ms later. No full gap in 359 samples. |
| Data arrives during a tail request | Keep the visible batch, remove overlap from the late page and keep its continuation. | Store tests cover both arrival orders. A controlled live network race remains to be run. |
| Hidden or switching feed | Stop the old media owner and reject a stale gesture. Preserve separate viewer, source, topic and feed scopes. | Lifecycle and store tests. Cross-account device replay is outstanding. |

### How Home works

[FeedList](../../../apps/mobile/src/features/feed/components/feed-list.tsx) holds the live list and the unaccepted queue separately. [The native store](../../../apps/mobile/src/features/feed/state/use-feed.ts) and [external store](../../../apps/mobile/src/features/feed/lib/bluesky-feed.ts) can consume a subset by ID. The queue itself drives the count. Reaching the first **loaded** card no longer clears the unread count. Native shows the exact number above 20 so each reveal remains visible. Following keeps its two source indicators. Ranked feeds say “unseen” because server order can put an older item first. Latest counts items newer than the current chronological head.

[The preview window](../../../apps/mobile/src/features/feed/lib/home-pull.ts) mounts at most three cards outside the recycler. A long queue reserves the first for a tap and the two nearest for a drag. A short queue shares the same measured strip. It is clipped, hidden from accessibility, noninteractive and assigned an inactive media scope. The actual feed owns taps, impressions and playback. The first identifier and the two neighbours can change independently. Newly discovered rows do not enter FlashList merely because the user is at zero.

[Pull handling](../../../apps/mobile/src/components/feedback/use-pull-to-refresh.tsx) measures only the extra downward travel after reaching the upper bound. Android tracks the strip on the UI thread. At release each card requires 35% of its measured height or 64 logical pixels, whichever is smaller. A missing height stops the selection. There is a 130 ms snap with system reduced motion support. Cancellation, reversal, a changed set of neighbours, disabled feed and a new gesture can invalidate the pending update. A World-only queue retains the full-pull action. A full pull with no arrivals runs refresh. UIKit bounce samples after release cannot acquire the strip again. The iOS case has test coverage only.

[The pill](../../../apps/mobile/src/features/feed/components/new-content-pill.tsx) sits below the actual visible composer, with a 45% dark resting tint, clipped blur on supported Android versions, a pressed state, ripple, accessible label and local avatar fallbacks. It uses the feed as the blur target. The new expo-blur dependency requires a native build. The signed production package on the phone was left intact.

## What failed during implementation

| Build and trial | Observation | Decision |
| --- | --- | --- |
| C07 | Admitting 11 cards together on pull produced a 1,242 ms blank interval. The near-white threshold was crossed at 2.375 s and recovered at 3.616 s. | Keep the reading list intact while dragging. |
| D01 | Single-card placement took 495 ms and the corresponding clip had no full gap. The card could still arrive behind the finger. | Prepare a bounded preview before the drag. |
| E | Inserting rows around a native anchor during the initial grace period moved the card while idle. | Remove the grace period and keep preparatory work outside FlashList. |
| F01–02 | A preview followed the finger but remained over the list. The JavaScript gesture path logged one acquisition without a matching release. | Move the measured gesture path to UI worklets. Test the actual release, count and destination. A populated screenshot alone misses this failure. |
| G01–03, G13 | Partial reveals worked. Tapping 14 took 2,042 ms to the React commit. | Prepare the first card separately for long queues. |
| H02, H13 | An Android anchor sometimes retained the previous row. A corrective reselect started 780 logical pixels down even after a deliberate reveal. | Keep native anchoring disabled at the head, restore it below the edge and cancel corrections on new input. Record an identity comparison and offset without logging post IDs. |
| I02, I13, I03 | Both drags and the tap matched their intended first row at offset zero. | Retain the measured strip and verify forward scrolling separately. |
| I11 | During the 12-fling sequence there were six consecutive near-white samples from 8.233 to 8.449 s. | Reduce Android coasting slightly, then repeat at comparable depth. Keep a bounded recycler budget. |

### Timing the tap

The [I03 frame comparison](after/Imatch.csv) tests the visible destination against the last captured title and upper text region. It first changed by over 1% at 1.406111 s and matched the destination within 1% at 1.507522 s. That is **101.4 ms between visible changes**. The frame at 3.599 s briefly differed by 2.94% and the next sample matched again. No reading-area gap occurred in [224 frames](after/Ipill.csv). The matching first row was confirmed independently by the placement marker. H03 showed a similar early match with [17 queued](after/Hmatch.csv).

In I03 the press handler began the return in the same millisecond. The React layout effect fired after 1,488 ms, the return finished after 1,823 ms and the identity check ran after 2,383 ms. The first preview is display-only during reconciliation. A fast visual response does not guarantee an immediately interactive card. The two clocks have different origins. These tests do not establish hardware touch-to-photon latency or a p95 from a single tap.


K03 repeated the tap with 14 queued. [The visible region](after/Kmatch.csv) first changed at 1.416111 s and matched at 1.532344 s, 116.2 ms later. The commit took 1,363 ms. During K02 a real arrival raced the reveal. There were 14 when the gesture began, 15 just before release, and 14 after one was accepted. The older trace estimated 13 at release from a captured count. The actual pill correctly showed 14. The final trace removes the estimate and logs committed counts including zero.

## Scrolling, transitions and retained work

### Forward motion and the return home

In the original Z07 test an animated deep return crossed unprepared rows, producing eight blank runs and 115 missed deadlines out of 192. The new [return logic](../../../apps/mobile/src/features/feed/lib/feed-return.ts) eases within one viewport and resolves row zero directly beyond it. It invalidates pending callbacks when the reader takes over. Repeated corrections to a stale offset can otherwise interrupt a subsequent drag.

| Return | Starting offset, dp | Time from begin to end, ms | Missed / rendered | Android p95, ms | Full gap samples |
| --- | ---: | ---: | ---: | ---: | ---: |
| C16 | 28,147 | 1,946 | 51 / 73 | 46 | 0 / 229 |
| D15 | 20,533 | 1,306 | 32 / 63 | 57 | Capture ended before tap |
| G12 | 23,206 | 1,247 | 35 / 69 | 77 | 0 / 212 |
| I12 | 19,584 | 1,537 | 50 / 58 | 89 | 0 / 172 |
| K06 | 20,270 | 1,320 | 36 / 62 | 57 | 0 / 209 |
| K09 | 31,622 | 1,514 | 46 / 51 | 97 | 0 / 162 |

The matched return clips look filled throughout. The 500 ms destination goal remains open. For comparison, [G10 and G11](after/Gscroll.csv) produced zero full gaps in 546 frames, and [D13 and D14](after/Dscroll.csv) produced zero in 728. A later [I11 run](after/Iscroll.csv) failed once. A shorter coast setting also failed twice in [578 frames](after/Kscroll.csv) with 789 ms of near-white content and twice in [792 frames](after/Kscroll2.csv) with 619 ms. Some full-body samples were uniformly 249 on a grayscale scale from 0 to 255. This is a different failure from a visible card with missing artwork. Live content, temperature and actual travel differ. The K experiment did not justify retaining the friction change.

The final Android approach restores normal fling physics. Each mounted row registers its identity in a list-local set. At layout commit the list finds the last consecutive mounted row from the first visible index. A recycled card left beyond a hole cannot extend that bound. On forward momentum only, when less than 15% of a viewport remains below the screen, a nonanimated command to the current position stops inertia once. The guard leaves direct dragging, reverse motion, deliberate top returns and the real tail alone. Its tradeoff is shorter travel when React is behind. The queue and the scroll window have separate ownership.

### Explore and navigation

The [Explore screen](../../../apps/mobile/src/features/explore/components/explore-screen.tsx) keeps its scroll parent stationary during a pull. Header state follows deliberate movement and reversal. The tab rail covers the content edge, addressing the narrow strip of underlying thumbnails in the supplied still. A Gust rail alone cannot complete the first post window. There is an initial post skeleton while results are unresolved, a continuation skeleton at the tail and a per-image loading state. Resolved empty and failed searches retain their own states.

Each signed-in pair used two 2.4 s gestures with 121 points, including the held reversal. The baseline showed 13 switches. A clean pair has four, one hide and one show per gesture. The numeric test follows the orange selected-tab underline. It does not measure touch latency or detect every content flicker.

| Runs | Switches in paired clip | Miss rates | Frame p95 |
| --- | ---: | --- | --- |
| Original Z14 and Z15 | 13 | 60.3%, 77% | See original ledger |
| D06 and D07 | 4 | 26.82%, 46.40% | 31, 34 ms |
| G07 and G08 | 4 | 50.00%, 58.57% | 31, 29 ms |
| I08 and I09 | 4 | 54.14%, 55.24% | 26, 32 ms |

The [I recording](after/Ihold.csv) crossed at 1.674, 2.202, 6.083 and 6.872 seconds. The hold no longer oscillated in this sample. I07 entered Explore with 28 misses out of 124. I10 returned with seven misses in only 14 frames and a 347 ms maximum retained frame. The short Home sample is too small for a stable estimate. D08 also had a 409 ms frame. Investigate the first Home reactivation commit, player handoff and number of retained views before shortening another animation.

The shared header, dock and [pager](../../../apps/mobile/src/features/feed/components/feed-pager.tsx) coordinate visibility, gesture ownership and focus. Inactive surfaces should not consume Back or cover the active screen. Related pull and header changes cover People, World, community discovery, public and private community entry, Lemmy and Hacker News. Exercise long lists, a stopped fling and keyboard dismissal on each before rollout. The paired physical regression above covers Explore For you.

### Drawers, media and actions

The [sidebar container](../../../apps/mobile/src/components/surface/sidebar-reveal.tsx) stages expensive content behind the initial reveal and releases temporary rendering resources. [Home](../../../apps/mobile/src/features/home/components/home-right-sidebar.tsx) uses section skeletons during loading. Back and accessibility target the visible plane. The profile drawer served as a control. C01 and C03 missed 110 of 229 frames opening the right side. The profile comparison C05 missed 42 of 137. In I05 the right side still missed 61 of 94 and I06 missed 59 of 70 on Back. The original repeated right openings missed roughly 90%. The comparison is directional. More work is needed to match profile and to reduce closing cost.

The [hold recognizer](../../../apps/mobile/src/features/feed/components/media-hold.tsx) prepares the preview and its bounds. [The media preview](../../../apps/mobile/src/features/feed/components/media-preview.tsx) uses one animated gesture surface, a poster before video readiness, a drag handle and a toast host in the modal. C17 recorded 131 misses in 178 frames with p95 65 ms. D03 recorded 101 in 167 with p95 40 ms. Different media were visible. Recognition to mount was 80 ms after the hold gate. D04 logged 183 ms from dismissal callback to close. The 80 ms interval excludes the time the finger must remain down.

[Engagement feedback](../../../apps/mobile/src/features/feed/lib/engagement-feedback.ts) handles acting and undoing, including a failed upstream response. The external interaction path, native media actions and World cards share the relevant feedback. No posts, bookmarks, amplifications, comments, messages or moderation actions were submitted as part of verification. Correct text and failure handling have test coverage. End-to-end success, reversal and rejection on a disposable account remain open.

[World preview](../../../apps/mobile/src/features/world/world-preview.ts) follows the available photo layout. No art omits the image, an uncertain image uses a compact layout and confirmed wide art retains its aspect. A failed [link preview](../../../apps/mobile/src/features/feed/components/post-link-embeds.tsx) no longer fills a large card with the broken-image mascot. The headline, publisher and link remain usable. This changes display behavior. It cannot recover an image the publisher or image proxy does not provide.


## Startup sample

[Thirty untouched process launches](after/openings.csv) used the K release build and the same signed-in installation, prior to the final momentum guard. App storage and caches persisted. The lab runner relaunched the app, waited for the first settled layout and allowed an extra second of trace collection. Times are milliseconds, except proportional set size in KB. The p95 uses nearest rank.

| Measurement | Min | Median | p95 | Max |
| --- | ---: | ---: | ---: | ---: |
| Android activity launch | 943 | 1,100 | 1,286 | 2,133 |
| JavaScript entry to Home focus | 402 | 447 | 484 | 759 |
| Focus to first layout | 1,670 | 2,183 | 2,671 | 2,894 |
| Focus to settled layout | 3,226 | 4,191 | 5,662 | 6,389 |
| Last source state to settled layout | 51 | 142.5 | 547 | 830 |
| Post-launch PSS | 467,734 | 540,739 | 611,520 | 613,221 |

All 30 first layouts were marked provisional, all 30 settled at index zero and none logged a manual batch admission. Four capture windows also saw a later queued count. A short capture cannot establish the absence of a later probe in the other runs. Layout events are proxies for presentation. The captures intentionally contain no post identities, so they cannot establish that the server returned the freshest eligible set. The 250 ms goal from source settlement to layout failed at p95. The first launch after installing M took 2,429 ms for Android and 8,157 ms from focus to settled layout. That separate observation is outside the K distribution.

A scoped preview less than 24 hours old has a 350 ms fallback timer. Older, invalid or absent previews use 2,500 ms. Neither figure is a deadline for first paint. The timer begins once prerequisites are ready and the JS thread can run. Trace the session, policy, native first page and external first page separately before changing these constants. Waiting for the slowest live source is still visible. An idle reader who has already received the live mix must retain that mix while subsequent probes update the pill.


## Reconnection and repeated input

During the interruption, the [event trace](after/events.csv) captured a separate unscripted sequence labelled M-live. The visible queue started at 18. Eight one-post admissions produced eight matches at offset zero. While those gestures were happening another post arrived, raising the count from 13 to 14. The queue ended at 11. M03 then accepted all 11 in a single tap. The [first-card comparison](after/Mmatch.csv) reached the final content 110 ms after the initial visual change. The commit took 1,667 ms. The unscripted sequence has no reset-bounded Android frame counters and is excluded from all timing distributions.

On the next build N01 left 15 queued, N02 accepted one and N03 accepted 14. Both placed the requested card at offset zero. The N03 React commit took 1,280 ms. The [tap recording](after/Nmatch.csv) matched on the first changed sample. That timing is below the resolution of this comparison. N02 still missed 163 of 166 frame deadlines, including 163 slow bitmap uploads. The video at the head, continuous rendering under the blur and image decoding are candidates for an isolated comparison. The recording does not attribute the cost to any single component.

### Why the first two momentum checks failed

M04 and M07 produced 2,068 ms and 574 ms of near-white samples during forward scrolling. The corresponding return clips contained none. The trace had no momentum begin events. Android ScrollView requests native momentum events only when a momentum callback is wired. Supplying a callback restored the events on N. N04 and N07 nevertheless showed 1,701 ms and 732 ms of empty samples. The repeated fast swipes shared a momentum interval, so treating every fling as a fresh momentum begin left the intervening releases unprotected. The next revision arms the check at each drag release and disarms it on a new drag, a stop or the end of momentum. A missing measurement cannot expand the previous known boundary.

## Coverage beyond the measured flows

Use the [baseline route ledger](README.md#route-and-section-coverage) for the original entry paths and the [engineering checklist](README.md#final-checklist) for unverified branches. The following table identifies the change and what a new test must establish. A shared component change alone does not establish a route pass.

| Area | Work in this change | Remaining device check |
| --- | --- | --- |
| Search and suggestions | [Spotlight](../../../apps/mobile/src/features/search/components/spotlight-modal.tsx) defers history work and binds the result and late session cookie to the current viewer. | Rapid type, Back, keyboard, slow response, empty history, scope switch and failed sign-in. |
| Gusts | [Gusts](../../../apps/mobile/src/features/gusts/components/gusts-screen.tsx) reselect and media lifetime are coordinated with active navigation. | Deep reselect, seek, interrupted hold, captions, background and audio teardown. |
| Community surfaces | Shared pull and header changes in directory, detail, private landing and Lemmy. | Join, leave, channel, topic, nested thread, compose and moderator branches require controlled data. |
| Settings and messages | [Settings pager](../../../apps/mobile/src/features/settings/components/settings-pager.tsx) hides covered pages from accessibility. [Conversation list](../../../apps/mobile/src/features/messages/components/conversation-list-screen.tsx) handles a singular Den. | TalkBack, both themes, enlarged type, six tabs, drafts, conversation changes, read receipts and private notifications. |
| Profile and library | Drawer and active-plane behavior is shared. C05 measured profile opening. | Profile tabs, history, bookmarks, badges, follower lists, federated profile redirects, hashtags and network collections need populated fixtures. |
| Post detail and creation | Shared card, action feedback, preview and media handoff changes apply where those components are mounted. | Replies, gallery, Eddies, camera, uploads, submit, deletion and error retries were not performed against the live account. |
| Identity and fallback | No server, authentication protocol or ranking changes. Baseline guest and signed-in observations remain available. | Signup, email verification, reset, expired session, help, legal, deletion status, unsupported links and unknown routes require a separate fresh-state matrix. |

## Evidence and reproduction

The original app was 0.6.91 (1000820). A separate locally signed release variant named **ASM Performance** kept the installed package, credentials and storage isolated. Later builds used version code 1000822 and the arm64 release target. The signed-in lab app was left installed. No production build was published. The live network, caches, media, phone temperature and background work varied. Thermal status 2 was observed in multiple runs. The observations come from one device and live data. No randomization was used.

| Build | APK SHA-256 prefix | Interpretation |
| --- | --- | --- |
| A and S | d05a809f7ae1a222 for A | Initial guest and signed-in checks. S denotes the signed-in trial group. |
| B | 9ccbc7385f56df16 | Local acceptance timing |
| C | 349e9bc77af4c882 | Batch reveal and first return recording |
| D | 582111e629501b11 | Single reveal, preview and Explore |
| E | a36924093dbd3183 | Discarded automatic staging |
| F | 1132d7b0d77e070a | Stuck preview |
| G | 2a7dfecffef5e2ea | UI-thread gesture |
| H | 20881517c24073d8 | First-card preview for the pill |
| I | 29afbd0b0c92740d | Explicit top placement and matching |
| K | e227c5470f1059c5 | Exact counts, temporary friction experiment and 30 launches |
| M | 208ecdf460c90d38 | Mounted-window tracking |
| N | 60c0cd30653a420f | Explicit momentum subscription |
| P | b49c07c8bd13e7fd | Installed build with a guard at each drag release |

- [Action windows](after/actions.csv) contain Android gfxinfo counts and percentiles since a reset, plus post-action PSS, RSS and view count. A window starts before the action and includes about 1.25 s of settling after the automation command. It can end before a slow commit finishes. PSS includes proportional shared and swap accounting. A high point is not proof of a leak.
- [Frame samples](after/frames.csv) include only retained flag-zero rows with a valid completion interval. Each window is a bounded history. Counts cannot be reconstructed by adding those rows. The slow UI, upload and missed-vsync counters can overlap.
- [Event records](after/events.csv) use elapsed milliseconds within each capture. A capture may include several consecutive gestures. I02 includes I01, I12 includes the paired scrolling run, and each M, N or P stress capture includes the reverse and return. Records from overlapping system log windows were deduplicated. Launch samples have a separate origin. Production builds leave these diagnostic markers off unless EXPO_PUBLIC_MOBILE_TRACE is enabled.
- [Startup records](after/openings.csv) use the Android activity event and monotonic JavaScript lifecycle marks. Android activity time and first card layout measure different milestones. Do not sum them.
- Screen recordings were temporary, control-free scrcpy captures with audio disabled and a 1,280-pixel long edge at up to 60 fps. All gestures came from the bound device controls. Only numeric CSVs are published. No post text, image pixels, sign-in information, raw device logs or video files are in the evidence.
- For each scroll and return file, pts is presentation time in seconds. next_ms weights each sample until its successor. The light-theme classifier scales to 145 × 320 and measures pixels below gray 222 inside x=6–138 and y=67–286. Less than 0.5% marks a candidate full gap. A filled frame can still represent stale content, a partial gap or a skeleton. A uniformly bright photo can produce a false positive. This measurement is unsuitable for dark mode.
- Hold files record the selected-tab underline y-coordinate within the upper strip. Hysteresis uses y below 140 and above 190. Match files compare a 270 × 68 crop at (10,206) after area scaling to 290 × 640 against its first and final samples. A changed pixel differs by over 32 gray levels. One percent of the crop is the change or match threshold. Clips with no independently visible press frame cannot supply a response time.

To repeat on this phone, start at the mixed For you head, wait for a nonzero count and note the leading post. Pull 110 physical pixels over 620 ms, then 901 pixels over 1,420 ms. Confirm the card and count after each release. Tap the pill and wait for the first row to become interactive. For the stress sequence, swipe from (745,2300) to (746,545) twelve times with 50 ms pauses, reverse 580 pixels and tap the selected Home dock icon. Repeat with seventeen swipes. Verify the selected dock and current screen before using coordinates. Compare live offsets as well as swipe counts. For the long-press comparison, D03 used a 750 ms hold and D04 dragged the preview closed.


## Checks and release checklist

The 2,418 mobile tests in 390 files passed with 11,586 assertions. The workspace type check passed 16 of 16 tasks. The workspace check passed formatting, lint, Rust formatting and Clippy. Since the workspace check rewrites files, it ran in a disposable copy of the current source with the installed dependencies. The changed mobile files also passed direct formatting and lint checks. Architecture regeneration and the generator consistency check passed. The installed variant was built from the local mobile source with diagnostic events enabled. No shared backend or store release was changed.

### Verified in this pass

- [x] Preserve the live first card during a probe, keep the pill visible, and handle a short pull, a partial reveal, a later arrival and a tap on the remaining batch.
- [x] Exercise the first live mix, reader engagement, delayed preview, backfill, source overlap and partial acceptance in tests. Record 30 untouched launches on Android.
- [x] Test reversal, cancellation, a hidden feed, stale measurement and iOS bounce handling in the mobile suite. Confirm ordinary refresh after clearing the queue on Android.
- [x] Compare the original Explore hold symptom with repeated signed-in pairs. Check the tab seam and count transitions separately from janky frames.
- [x] Replay 12 and 17 rapid flings, reversal and Home reselect. Check recorded coverage and publish failed and successful trials.
- [x] Add Home drawer and Explore skeletons, RSS fallback behavior, engagement feedback and a single media preview surface. Retain unit and integration coverage for the changed paths.
- [x] Publish sanitized measurements, architecture notes, build identifiers, test results and remaining checks.

### Still open before calling the whole app fixed

- [ ] Reduce focus-to-live and source-to-layout p95. Compare first eligible IDs against a controlled, viewer-scoped server fixture and test restored anchors, drafts, offline recovery and account switches.
- [ ] Bring local acceptance and the deep return under their targets. Trace input readiness, image decode, native view creation and the first interactive frame separately. Test large queues, Following with two indicators, World-only and different font scales.
- [ ] Repeat matched depth runs at 1, 10, 30 and 60 screens in both themes, with and without capture. Include reversals during pagination, short lists, active video, a large photo and a slow connection. Detect partial whitespace and verify the guard does not strand the reader at a boundary.
- [ ] Lower the missed-frame rate for Home, navigation, the drawer, blur over live video, preview entry and reactivation. Instrument gesture start to usable content and Back, including the five-second tail. Compare left, right and nested drawers at the same temperature.
- [ ] Run repeated equal-depth memory loops with idle samples and track image, decoder, WebView and native view owners. Validate on a lower-memory Android device and physical iOS hardware.
- [ ] Complete the route and account-state matrix above. Check TalkBack, enlarged fonts, light and dark themes, keyboard and system insets. Verify live mutations, failed upstream actions, permissions and private flows with disposable accounts and controlled content.
