# Home continuity and live blur on Android

The follow-up uses the signed-in ASM Performance release package on the physical realme RMX5030, Android 16, light theme, 1272 × 2800. The original installation retains its own storage. These are separate runs against changing live posts. The [original audit](README.md), [first implementation](implementation.md) and [native rendering trials](native-renderer.md) retain the earlier failures and release targets.

## Reproducing the overlap and scroll jump

1. Open mixed For you with a visible composer. Let new posts queue without touching the screen. Check that the top card remains in place and the pill appears.
2. Pull down from the upper edge of the list by 378 physical pixels over 870 ms. Release within a post taller than the exposed portion. Read the last line of the new card and first line of the existing one.
3. Move back toward older posts by 210 pixels. Reverse direction, then repeat with an 805 px swipe over 985 ms. Look for a detached composer, repeated content or an extra card of travel. An 805 px stroke on this device normally moved the list about 261 dp at finger lift, including touch slop.
4. Stop inside a newly revealed card, touch down during settling and reverse. The new touch owns positioning. Repeat with a tap on the pill from a partial card, a fully visible head, a nearby offset and several screens away.

The editor formerly moved independently of the tabs. A partial reveal left a nonzero native offset while the reader was still at the logical head. That offset could retract the tabs and leave the editor across a visible post. Translating the scroll parent also changed local finger coordinates. The Android renderer now moves only the drawing canvas. The adjacent strip and the list share that movement, and the editor and tabs use the same header origin. Moving toward newer posts spends the remaining hidden portion first. Moving toward older posts retracts the editor before the header can hide.

A second failure occurred after a successful handoff. When ordinary anchoring resumed, FlashList could apply the height of the same prepend again. The first departure from the head now resets the saved layout anchor for one commit. Normal recycling and position tracking continue afterward.

| Run | Observation | Result |
| --- | --- | --- |
| AF01–02 | 349 dp card, 132 dp exposed, zero consumed by Android | Landed at 217 dp. The next short reverse ended at 280 dp. The composer stayed attached. |
| AF03–04 | 325 dp card, landed at 160 dp, then an 805 px swipe | Ended at 747 dp. The extra 326 dp almost exactly matched the card. This build failed. |
| AG02–05 | 482 dp card, 132 dp exposed | Landed at 351 dp. Short reverse ended at 413 dp. After reaching zero, an 805 px swipe ended at 261 dp. |
| AG06–11 | Two complete small cards on separate pulls | The single-row admissions each landed at zero. The next 805 px swipes ended at 261 and 262 dp. |
| AH07–08 | 191 dp card, 131 dp exposed, queue 14 to 13 | Expected and observed offset 60 dp. The next 805 px swipe ended at 322 dp, a 262 dp change. No extra card. |

The first layout marker for AF00 was 2,736 ms after JS entry with a lead age of 218 seconds. AH00 measured 4,082 ms with a lead age of 106 seconds and a 2,244 ms freshness check. Neither used the saved preview as the first measured row. These samples still show a slow start. They exclude process creation before the JS marker.

## Missing line after a news story

An inserted World story has its own renderer. It can appear in the header, inside another list cell or in the tail. A separator between recycler cells cannot cover all three. The phone reproduced the reported RSS to Bluesky pair. At x = 15 the two preceding dividers occupied physical rows 1249–1251 and 1582–1584 with intensity 229 on a 249 background. There was no corresponding line after the RSS story. AH changed ordinary rows and still failed after an injected story. The shared divider now follows the story itself in every slot. Each standalone card and final reply owns one full-width themed 1 dp line. An intermediate thread reply keeps its connecting rail.

## Related checklist work

- Navigation and drawers now handle interrupted transitions and late callbacks, respect reduced motion and stop retained drawers from doing visible work while closed. The two Home right-drawer opens took 381 and 519 ms between moving and open markers. AF07 and AF09 used Back. Opening p95 was 38 and 42 ms. Back p95 was 65 and 48 ms.
- Explore retains scroll state and guards stale People requests. World pagination and scoped search handle retries and partial results. AF10 entered Explore. AF11 and AF12 replayed the 121-sample, 2.4 s reverse-and-hold input. The [first trace](after/continuity-hold-1.csv) and [second trace](after/continuity-hold-2.csv) cover 433 recorded frames. Each replay crossed the hidden and extended thresholds once each. The earlier repeated flicker did not recur in these two trials. Frame p95 remained 27 and 32 ms. PSS reached 989,360 KiB in AF11. Sample again after idle and across repeated navigation cycles before drawing conclusions about retention.
- Media changes cover missing video posters, recycled pause state, offscreen playback and interrupted previews. The app skips redundant close notifications. The RSS preview fallback and the row divider are independent paths.
- Community readers and profile lists guard paging, sticky controls and stale updates. A failed follow rolls back and reports failure. Hacker News retries the failed page mode and retries a bookmark read interrupted by a tab change. An obsolete response cannot overwrite a newer toggle.
- Settings, legal and guest screens received changes for focus, keyboard avoidance, pager interruptions, timers, stale loads and draft retention. These changes have automated coverage. They do not establish physical performance on every route.

AI07 verified the in-feed World story followed by a Bluesky post. All 1,272 pixels in each of rows 1731–1733 measured 229, with the neighboring background measuring 249. AJ07 reproduced the boundary with a different publisher at y = 1922–1924. The two runs cover different news-card heights.

## Unseen pill and placement

AG had a translucent fill without live Android blur. The handle behind the label could be read. AH restored the native Expo effect with one shared target around the scrolling viewport. Text strokes remained visible on this high-density display. AI and later use the feed renderer’s display list. A pill reads a clipped rectangle in density-independent pixels, padded by 16 dp on each edge. A 10 dp hardware blur is applied to that small region below the existing rail tint. The avatar stack, label and action stay outside the filter. The two Following pills share the source. When the queue clears or the tab becomes inactive the last consumer releases it. Android 12 and higher use the native effect. Older Android versions keep a translucent rail. Existing binaries without the new native capability use the Expo path on supported Android versions. The iOS blur is unchanged.

A settled head and a partially read tall post already had a prepared destination. An ordinary tap a short distance below the head still scheduled a separate scroll to the old position before committing data. The new path can paint the measured destination when the reader is within one list viewport. It applies zero in the layout pass for the matching ID. Longer returns still use the recycler. A subsequent touch invalidates the pending landing.

| Run | Queue and tap distance | Preview and timing |
| --- | --- | --- |
| AH09 | 18 posts, 342 dp | No prepared display. Commit at 937 ms. Placement marker at 1,270 ms. |
| AJ08 | 12 posts, 373 dp | Prepared display. Commit at 645 ms. The placement event still showed the previous offset. Both recycler and scroll event reported zero in the delayed check at 1,160 ms. |

The AJ08 recording shows the first pressed frame at approximately 1.582 s and the requested post by 1.672 s. A thin strip of the previous post was visible while the editor expanded. The next renderer change clips the previous timeline to the space below the incoming card. The delayed check is a diagnostic sample, not a stopwatch for first paint. The app must still reconcile the full batch. Frame p99 reached 300 ms on both taps. The visible response and the time to full interactivity need separate measurements.

## Measurement files

[Inputs](after/continuity-gestures.csv) · [frame counters and memory](after/continuity-actions.csv) · [per-frame timing](after/continuity-timing.csv) · [release events](after/continuity-events.csv) · [recording coverage](after/continuity-frames.csv)

- Counters come from Android gfxinfo reset before each command, followed by the input, 1.55 seconds to settle, frame stats and meminfo. PSS and RSS are KiB. The timing file includes unflagged frames from the first window in the retained frame history. This history can be shorter than the full counter interval. Individual timing columns are differences between successive Android timestamps. The total spans intended vsync to frame completion.
- Events use milliseconds from the first captured event in each file. The AGtest trace covers AG02–05, AGcycle covers AG06–08, AGpartial covers AG09–11 and AGconfirm covers AG15–17. AG12–14 had overlapping input and were excluded. AHpull covers AH07–08. The glass traces cover six unrecorded alternating swipes per build. One intervening device screenshot was taken during the AI series. The traces omit account identifiers, post content and raw device logs.
- Recorded pulls and taps use scrcpy in read-only mode at up to 60 fps, 1280 px long edge and 6 Mbps. The coverage test downsamples to 145 × 320 grayscale, counts pixels below 222 in columns 6–138 and rows 67–286 and flags frames below 0.5% ink. This catches an entirely white viewport. It cannot rule out partial holes, repeated images, missing separators or a displaced header. Recordings and screenshots stay out of the repository.

## Repeated unseen posts

The external probe knew only IDs still on its pages or in its pending array. A refresh, another tab or a new process could make a familiar post eligible again. The previous tap also drained raw source buffers, so filtering the pill label alone would have let hidden candidates reappear.

The new index tracks the ID and observation time for visible rows and the items accepted by a pull or pill. Accepting a batch acknowledges its arrival without crediting impressions for offscreen posts. Each source has a separate ID namespace. The same viewer’s Home tabs share the index. The history is limited to 24 hours and 1,152 IDs, or 384 with extended history disabled. It is cleared on logout and when offline viewing history is removed. Existing recent For you Bluesky viewing history can seed the index on upgrade. Expiry, eviction, cleared storage and termination before the delayed write can all limit recall. A ranked opening can still contain a familiar post. The index applies to the unseen queue, independently of ranking.

- AM00 opened with a 14-second-old lead. Five pending posts appeared without shifting the reader. AM07 pulled one 381 dp card to a partial offset of 253 dp. Both readings matched the requested offset, and the count fell to four. AM08 accepted those four, committed at 414 ms and reached zero in both position readings. The pill disappeared. Its frame p95 of 200 ms is still a failure.
- The next process launch, AN00, kept the same app data. ANprobe showed **0 pending from 10 external candidates**, then **1 from 11** about 15 seconds later. The pill for the single arrival was visible. Counters combine the effects of eligibility and deduplication. The deterministic tests separately replay identical IDs across two app instances, an account change and a duplicated upstream response. No post IDs are in these logs.
- Repeated fast drags could cancel a settling animation by immediately writing zero to the strip. The Android gesture handler now stops the old glide at the displayed position. The next downward drag starts there. The test interrupts at 171 dp, moves 40 dp to 211, finishes at 234 and verifies one admission. A touch without another drag rolls the preview back.
- In AM07 the card stayed aligned but a still image showed the gray loading surface in two recorded frames during the switch from preview to live cell. The next build shares the decoded still by media object, exact URI and feed scope. The weak lookup is released 750 ms after the pending component leaves. Animated media, uncached sources and grids keep their own loading paths.

## Scrolling cost with the live pill

Each series alternates three up and three down swipes, 805 physical pixels each over 985 ms. Screen recording was off for these counters. The per-action p95 values are summarized by their median. The last column uses the retained raw frame history for the same gestures. Android’s deadline classification and the timing history use different subsets. The posts, media and operating temperature were uncontrolled. These are observations on a single device.

| Series | Android surface | Janky frames | Median of p95 | Median intended vsync to completion |
| --- | --- | ---: | ---: | ---: |
| AG18–23 | Flat translucent fill | 311 / 617 (50.4%) | 30 ms | 26.87 ms |
| AH01–06 | Expo live blur | 351 / 574 (61.1%) | 33 ms | 35.29 ms |
| AI01–06 | Small native blur patch | 383 / 608 (63.0%) | 34 ms | 31.90 ms |
| AJ01–06 | Same patch and nearby tap handling | 389 / 632 (61.6%) | 32 ms | 30.76 ms |
| AM01–06 | Shared viewport layer and clipped preview | 336 / 598 (56.2%) | 32 ms | 29.13 ms |

AI and AJ show why a smaller blur rectangle alone was insufficient. The viewport can now reuse one composited layer for both the main draw and the pill. During a pull, the timeline cache replaces the shared layer. The size guard is 4,194,304 pixels and low-RAM devices skip promotion. The first AL gesture series had other touches and was excluded. The AM series had the expected six drag ends. The live blur still costs time compared with the earlier flat build, and more than half of frames missed their deadlines even before blur was restored.

The [tap recording samples](after/continuity-taps.csv) compare a small patch under the pressed control against the first row. Pill luminance uses a 6 × 14 sample at (374,168) after scaling to 580 × 1280. The other column is the mean absolute luma difference from the final frame in rows 103–159 at 145 × 320. In AH09 the press was visible by 1,693 ms and the row first matched within three gray levels at 3,291 ms. In AJ08 those markers were 1,582 and 1,672 ms. These are separate posts with different media and queue lengths. An early visual match cannot prove input readiness.

## Three successive arrivals and a moving RSS boundary

AO00 (APK SHA-256 prefix `8322b85774fe4019`) reported first layout 3,014 ms after JS entry. The lead was 35 seconds old. The freshness read took 1,599 ms and contributed one post. After opening, the next live logcat reading showed 11 external candidates and three eligible posts. That reading came after the launch capture ended. The first peek confirms three. ANprobe also includes a follow-up logcat reading after the initial capture. The launch and probe clocks in the CSV each start at zero.

| Run | Physical movement | Reader outcome | Android jank | p95 |
| --- | --- | --- | ---: | ---: |
| AO07 | 378 px down | 3 to 2. A 726 dp card landed at the requested 593 dp. Release to placement took 152 ms. | 51 / 80 | 29 ms |
| AO08 | 1,570 px down | Continued through the same photo. The pill stayed at two. No app trace events were recorded for this gesture. | 52 / 89 | 32 ms |
| AO09 | 670 px down | 2 to 1. A 232 dp card landed at the requested 75 dp. Placement took 185 ms. | 54 / 85 | 32 ms |
| AO10 | 597 px down | 1 to 0. The 128 dp text card reached the top. Placement took 140 ms. A later probe increased the external candidate count from nine to ten while the visible count stayed at zero. | 56 / 88 | 29 ms |

The third admission exposed a separate jump below the first two cards. Frame inspection showed a photo on the third row during the preview. At handoff an RSS card took its place. Recomputing the news gap from the new head had moved the first story to a different thread. Offset and lead checks both missed it. The next build keeps the original ranked spacing origin during successive pulls. The complete timeline still participates in article-link deduplication. The regression tests cover two adjacent admissions, an unfinished thread, deletion of the original head, a conflicting article link and chronological Latest. The AO pulls exposed link thumbnails and a text post. The full photo sat higher in the first card and was revealed on the following drag. This is not a matched replay of the two-frame AM07 flash.

## Android still image handoff

AP07 used the release build with app tracing disabled (APK prefix `f94599abbb91fd9b`). The pill showed three at the start of the pull and two after it. The original top two posts stayed together. Android reported 40 janky frames out of 77 and a p95 of 36 ms. Scrcpy captured the photo changing to the gray placeholder and back. In a 36 × 42 px sample starting at (55, 230) after scaling to 330 × 726, mean RGB channel spread dropped from 143.1 at 2,141 ms to zero at 2,175 and 2,190 ms. The patch returned to 146.8 at 2,198 ms. Those timestamps bound a 23 ms interval from the first captured gray sample until color returned. The 30 fps contact sheet showed only one of the two gray samples.

A loaded image reference still goes through the image loader in a new Android view. Also, an adapter can rebuild the attachment object during admission. AQ uses a native view for a prepared still and draws its drawable directly, preserving aspect ratio and restoring its previous bounds. The lookup now matches reader and feed scope, media ID and exact URI even if the attachment was rebuilt. It holds at most four entries and drops an inactive entry after 750 ms. No bitmap crosses the JS bridge. Older modules keep the ordinary image view. A recording can only validate the visible result for the media it actually exposed.

AQ00 (APK prefix `3d526bbab1cb09c6`) started with tracing enabled. JS entry to first row layout took 3,719 ms. The 1,874 ms freshness check contributed no rows. The lead age was 50 seconds. AQprobe returned 12 external candidates and one pending post. All three initial pulls exposed YouTube embeds. They test mixed-feed order and placement independently of the native still view.

| Run | Result | Release to placement | Frame p95 / p99 |
| --- | --- | ---: | ---: |
| AQ07 | First new embed. Expected and observed 286 dp. Queue 1 to 0. | 89 ms | 32 / 44 ms |
| AQ08 | Continued through the same post. | — | 26 / 28 ms |
| AQ09 | Second embed. Expected 312 dp, observed 313 dp. Queue 1 to 0. | 89 ms | 25 / 53 ms |
| AQ10–11 | Reached the new head and reversed. The two new embeds were still followed by the original lead. No news card appeared between them. | — | 27 / 61 ms and 32 / 150 ms |
| AQ12 | Another candidate arrived during the return. The short peek ended below threshold and left one queued. | — | 32 / 89 ms |
| AQ13 | Third embed. Expected 309 dp, observed 310 dp. Queue 1 to 0. | 87 ms | 29 / 42 ms |
| AQ14 | Continued through that embed. The previous embed followed it. | — | 28 / 34 ms |

Placement means the first matching application marker. It does not include the rest of frame presentation or guarantee that the UI is ready for the next input. The three admissions above had 125 janky frames out of 234 (53.4%). The slower reverse after admission still needs profiling.

AQ15 switched to Latest. The previous lead was present as an ordinary ranked row without a pill. The first Latest layout took 2,255 ms from focus. The next three admissions were AQ16 (428 dp requested and observed), AQ18 (103 dp requested and observed, two queued to one) and AQ19 (314 dp requested and observed, one to zero). AQ17 and AQ20 continued through the taller posts. AQ18 included an unavailable quote and reached 48 ms p95. AQ19 had 60 missed deadlines out of 95 frames and p95 of 38 ms. PSS reached 700,761 KiB at AQ16, up from 448,099 KiB at AQ07. These include different media and a second tab. Test retention after an equal-depth return and idle interval before attributing this difference to a leak.

AQ19 exposed a single attached photo above a link. The [photo samples](after/continuity-photo.csv) use the same origin as AP07 and a 36 × 22 px patch to stay inside the shorter visible strip. Mean channel spread is the spatial mean of the largest RGB component minus the smallest at each pixel. From 2,609 ms to the end, all 46 recorded samples retained color (minimum 25.5) and mean RGB stayed at or below 50.7. The gray patch did not recur in this handoff. The samples have gaps and use different images. Repeat on equal content before drawing a general conclusion about sub-frame flicker.

## Same article, different caption

On the previous installation and again at AQ19–20 the same publisher, article link and picture appeared with different copy. The second post was timestamped as new. There are no raw post IDs in the evidence, so this observation alone cannot identify the upstream mechanism. An ID-only filter cannot suppress a separately published version.

The final build adds a second receipt for a single-photo article from an external source. It combines the network, author ID, normalized article URL and exact image URL in a digest. It does not store the caption or the two URLs in the arrival index. The key is computed once per immutable external post object. The same check runs at candidate selection, visibility, pull admission and batch acceptance. Each receipt occupies an entry in the same bounded history. This is prospective. An older installation that only saved a post ID has no article digest for that view. The policy can suppress a genuine caption update that retains the same article and photo. It deliberately allows another author, a different image URL, a reply, a quote or a boost. Plain links and galleries retain the ID check only.

The replay test uses two IDs and tracking parameters, first in one batch and again after writing and reloading history. It checks viewer isolation and distinct author, photo, article, reply and quote cases. This test is deterministic. A later live probe cannot establish that the publisher sent the same pair a second time.

## Verification and remaining checklist

The final ARM64 release build AS (APK SHA-256 prefix `f7f1a7a007da8d6d`) installed successfully over ASM Performance. The phone was in use in another app, so AS was not brought to the foreground. AQ is the last interactive build. The article digest and compatibility fix for URL normalization on Hermes were tested in code after AQ. The latter test runs with Array.prototype.toSorted unavailable. The ordinary installation and its account data are separate.

The final run passed 2,686 mobile tests across 429 files and 13,893 assertions. The separate web ranking suite passed 38 tests. Workspace checks passed with `bun run check`, `bun run check-types` (16 tasks) and `bun docs/architecture/source/render.mjs --check`. Across the recorded gestures in the coverage CSV, zero of 5,542 frames triggered the near-white viewport rule. The AP07 image failure and AO10 change in visible order both escaped that rule. Use the recordings and marker checks together on the next device run.

- [x] Keep incoming posts queued while reading at the head. Verify the count drops on admission and that a short canceled pull retains its item.
- [x] Replay seen IDs across restarts, Home tabs and account changes. Test the same publisher sending the same photo and article with a new caption.
- [x] Verify physical partial landings, reverse travel, attached composer, visible divider after injected news and live Android blur.
- [x] Verify that two successive pulls keep the original lead behind the incoming pair. Exercise photo transfer on Android and check that a different account cannot reuse the prepared view.
- [ ] Repeat the publisher replay on AS with a controlled pair of posts and compare per-source counts before and after a restart. Repeat across the 400 ms write window, cache eviction, offline mode and history removal.
- [ ] Profile release to interactive input during large pill accepts. Separate UI-thread work, drawing, bitmap upload and visible media changes. Repeat with equal media, no recorder and a fixed refresh rate. Keep live blur enabled for the release gate.
- [ ] Meet the frame, opening, memory and deep-return budgets in the [implementation checklist](implementation.md). Recheck rapid drag interruptions during settling, article changes during a pull, media grids and video. Verify partial holes and line positions at multiple depths.
- [ ] Complete the [original route matrix](README.md) on lower-memory Android hardware, tablets and iOS. Include accessibility, font scale, dark mode, slow networks, left and right drawers, and controlled private or destructive flows with disposable data.

## Android follow-up on Home scrolling and concealed media

The signed-in realme ran ASM Performance with live Android pill blur enabled. Each six-swipe series alternated between moving into older posts and coming back. The finger traveled 805 physical pixels over 985 ms, starting at (780, 1875) and (780, 1070) respectively. Each gesture had a separate gfxinfo reset and a 750 ms tail. No recorder ran during measurements. The median frame interval during motion was about 8.32 ms. The phone controlled refresh rate. A 15 ms frame can miss a deadline here.

[Per-gesture counters](after/home-scroll.csv) include Android frame totals, Android jank classifications and retained flag-zero frame timings. Jank percentages pool the six frame counts. The timing columns below are medians of the six per-gesture statistics. Draw measures IssueDrawCommandsStart to SwapBuffers. Complete measures IntendedVsync to FrameCompleted. Neither measures the delay until a tap works. The live feed changed across installs. Content, temperature, queue depth and media readiness were uncontrolled. Compare each series as a field observation.

| Series | Change or condition | Janky frames | p95 | Draw | Complete |
| --- | --- | ---: | ---: | ---: | ---: |
| BH | Installed baseline | 362 / 627 (57.7%) | 32 ms | 11.49 ms | 30.85 ms |
| CH | Reuse Home header, short composer and dock textures | 220 / 593 (37.1%) | 23.5 ms | 6.99 ms | 18.91 ms |
| DH | Trial with extra photo row textures | 263 / 566 (46.5%) | 26.5 ms | 8.31 ms | 21.63 ms |
| EH | Remove extra row textures and skip painting the closed profile | 130 / 581 (22.4%) | 13 ms | 2.82 ms | 10.89 ms |
| EJ | Same build with three unseen posts and live blur | 195 / 576 (33.9%) | 15.5 ms | 4.23 ms | 13.70 ms |
| GH | Pause hidden chat and community animations. Four arrivals appeared during the series | 145 / 579 (25.0%) | 13.5 ms | 3.06 ms | 10.99 ms |
| HH | Gradle release before strip clipping, no queued posts observed | 125 / 569 (22.0%) | 13.5 ms | 2.65 ms | 10.86 ms |
| HJ | Same Gradle release with the live pill | 198 / 592 (33.4%) | 17 ms | 4.11 ms | 13.06 ms |
| IJ | Android strip clipping, after a refresh, no observed queue | 170 / 554 (30.7%) | 13.5 ms | 3.21 ms | 11.52 ms |
| OH | Final O release at restored ASM row 9, one arrival during the run | 196 / 737 (26.6%) | 18 ms | 3.74 ms | 12.17 ms |

### What changed during the swipes

- The profile stays mounted on Android. Its opacity follows the first pixel of sidebar progress. At rest the closed drawer skips drawing, and animated direct-chat and community icons pause. The short inactive composer, header, dock and foreground of the unseen pill use bounded textures. The blur behind the pill keeps sampling the live viewport. Applying textures more broadly to photo rows was discarded. The graphics memory snapshots went from 171,076 KiB on C to 302,308 KiB on D with different posts. The later G snapshot was 169,460 KiB with total PSS of 619,384 KiB. These are individual observations, not a measure of peak memory.
- The gesture handler uses the UI thread's initial offset to distinguish a genuine pull from returning through the list. A 120-update reversal in the test sends one dock notification before reaching the head. Leaving the head in the other direction clears the refresh baseline once. A new probe alone cannot pull the reader away from a post.
- The profile still opened and closed on the phone. On G, opening missed 11 of 35 deadlines with p95 34 ms and closing missed 9 of 38 with p95 28 ms. The profile moving and open markers were 296 ms apart. The open marker measures animation completion, not first response.

### Perfetto and admission timing

Each separate Perfetto capture ran for 8.8 seconds with two gestures. The table restricts RenderThread slices to processes with ASM Performance frame timeline entries. Filtering matters because an unrelated system overlay lowered the unfiltered C drawing average to 6.38 ms. Full draws are the mean of Drawing slices for the whole 1272 × 2800 screen. The last column counts Bitmap#prepareToDraw at 145 × 160 pixels.

| Capture | Full draws | Mean full draw | Mean prepareTree | Repeated bitmap preparations |
| --- | ---: | ---: | ---: | ---: |
| BC | 151 | 11.96 ms | 1.71 ms | 66 |
| CC | 161 | 8.76 ms | 2.27 ms | 67 |
| DC | 154 | 8.88 ms | 2.75 ms | 66 |
| EC | 163 | 4.91 ms | 2.72 ms | 66 |
| GC | 178 | 4.63 ms | 1.79 ms | 0 |
| GD after opening and closing profile | 172 | 4.70 ms | 1.83 ms | 0 |
| HC without the pill | 168 | 3.30 ms | 1.18 ms | 0 |

The E partial pull admitted one of three, logged a matching head 128 ms after the reveal marker and landed at 29 dp. G admitted two individual cards over four pulls. The offsets were 308 and 540 dp, with matching heads at 135 and 125 ms. A partial post takes the next downward swipe before a further admission. On H a single pull admitted two, reduced the count from five to three and landed at the intended 331 dp. A matching head took 184 ms. The landing verification runs on a 200 ms timer after layout. That scheduled wait is excluded from the head timings.

In GR, input started at 1,339 ms and ended at 2,542 ms. At 2,440 ms the preview strip recorded all three rows. The total was 27.55 ms, with 9.53, 16.39 and 1.54 ms spent on each row in layout order. Only the last row was adjacent. In HR the preview took 4.54 and 20.51 ms on the two pulls. A separate 25.53 ms display list recording at 3,196 ms, after release at 2,781 ms, included 24.79 ms in the scrolling content. This second cost belongs to the recycler.

The Android FeedStripView skips recording any queued child whose bottom is at or above the revealed suffix. It keeps every child attached for measurement and lets the viewport clip fractional rows. Only crossing a row boundary requires a new child selection. The gesture can reverse across that boundary. Older native builds fall back to the existing wrapper. An isolated Kotlin harness using the actual class with stand-in view bounds exercised 1,951 positions across three rows, including exact boundaries, direction changes and jumps. The mobile component test checks that only adjacent posts enter this view and that press-to-jump retains a separate destination.

One attempt on I had overlapping phone input and was discarded. The retry IR reached the refresh boundary with an empty queue. Its 88.05 ms peak display list recording included 266 SVG views. The next build limited unused Android cells to eight, leaving the active render window intact. IS exercised one available preview on I and matched the requested post. The clip was not measured against an identical three-row sequence. GP, GR, HR and IS still report many missed deadlines on reveal gestures. In GR the app frame timeline tagged four of 172 samples with App Deadline Missed while gfxinfo reported 106 janky frames. They measure different things. The raw counters in the CSV use gfxinfo throughout.

OH finished at the same row, 57 dp into the card after starting at 55 dp. A probe reported one queued external post. The final memory sample was 177,892 KiB graphics and 600,420 KiB total PSS. This mixed run at depth cannot isolate the performance of a manual top reveal. The six-swipe summaries in the table use the series named in its first column. Other CSV rows are individual drawer checks, deeper pans, setup movements, or pulls rather than part of those series.

### Concealed media

The cover uses the attachment's bounded inline raster preview first. If that is absent or fails to decode, the cover tries the image derivative or video poster. The viewer cookie is limited to exact HTTPS media derivative and poster paths on the configured API origin. A third-party URL receives no viewer cookie. The cover disables persistent image caching, starts with an opaque gradient, and uses a new component identity when media or account changes. The player and full gallery stay behind Continue.

On Android 12 and later the filter runs on a quarter-width, quarter-height still. Scaling the filtered image past the edges keeps it concealed under the veil. Android versions without this filter and media without a usable still keep the opaque gradient. A temporary fixture put a bundled app icon into the preview of the warning panel on the realme. The icon appeared as diffused color behind legible text and the Continue button. No protected media was opened. The fixture was removed. Automated cases cover failed images, untrusted hosts, reused tiles, account changes and Android 11 fallback. This validates rendering and error handling separately from an authenticated CDN request.

### Cold start after leaving Home mid-post

The previous warm path used an in-memory scroll offset. Its disk path selected a visible ID without a URI scheme and could skip a Bluesky card in favor of an older native card farther down. Prefetch order could then put the same native cards ahead of the restored reader. The failure also applies outside the test runner. Forced launches make it easier to trigger.

The [position store](../../../apps/mobile/src/features/feed/lib/home-position.ts) saves a scoped row identity and intra-card offset. Home uses current eligible rows for the next five saved identities, preserving native threads as units in For you. A bounded preview can supply up to four non-explicit Bluesky posts outside Following. The normal visibility filters still apply. Reading history deletion, viewer cleanup and explicit returns clear the position. Stored data expires within a day. In-memory offsets continue to take precedence on a warm return.

The timing markers distinguish a request, the earliest layout and the settled measurement. The first layout can report the right index with zero inset while the native list is still measuring. Settled checks compare the actual first row by ID and report offsets in dp. No post ID or text is included in the counters.

| Build | Saved row | Cold result |
| --- | --- | --- |
| K | Bluesky index 1, 198 dp | Index 2 matched at first layout, inset 0 dp. No settled check in this build |
| L | Bluesky index 0, 295 dp | Matched at index 0 and 295 dp after layout |
| M | Bluesky index 1, 67 dp | Matched at index 0 and 67 dp. A grayscale screen comparison at 330 px wide found no shift in the 134 px regions starting at y 180 and 320. The lower region differed |
| M | ASM index 4, 119 dp | Requested index 9, then drifted to index 7 at 15 dp after earlier rows were measured |
| N | Retry M's ASM row at 119 dp | Matched index 9 at 119 dp in a 28-row timeline. Four position corrections occurred before the settled sample |
| O | ASM index 9, 55 dp | The first layout reported index 8. The settled sample matched index 9 and 55 dp after three corrections. A screen comparison of the upper and middle regions found the closest match one pixel above the prior position at 330 px width. The lower region changed |

The Android arm64 Gradle release used in the cold start check was installed as ASM Performance, SHA-256 prefix `fa4823ce49f10be1`. The primary app and its storage are separate. The scoped saved position requires the same viewer, preference scope, locale, tab and source. A filtered, expired or missing card can fall back to the eligible live feed. The time between first layout and the final marker includes scheduled verification and JS queueing. A matching last sample does not establish a motionless first frame. Early interaction cancels further corrections.

Workspace formatting, lint and all 16 type tasks passed. The mobile test run passed 2,695 tests in 431 files with 13,969 assertions. Web ranking passed 38 tests. Generated architecture files passed the consistency check.

- [x] Keep the Android unseen pill's live background while caching the label.
- [x] Check the warning panel over a safe on-device sample, including image failure and viewer change in component tests.
- [x] Restore Bluesky and ASM rows by stable identity and measure the offset after cold start.
- [ ] Measure uninterrupted and interrupted startup with controlled media at multiple depths. Track corrections and time to first usable input.
- [ ] Repeat matched three-row reveals with the same media, reversals, varied font scales and both pill modes. Check the exact divider and clip seam using high-speed video.
- [ ] Resolve remaining frame misses in presentation, recycler handoff and full refresh. Verify sustained memory and Android low-memory behavior. Repeat on iOS.

### Pulling through queued posts at the top

With the Android partial renderer, a drag previously waited for the header's dead zone, discarded the first movement beyond zero between scroll events and could give back as much as 64 dp at release. A new background result could also reset the preview while the finger was down. The preview now follows a recognized pan immediately. A resting finger can keep a 12 dp reveal on a tall card. A reversal below the threshold cancels it. A fling can carry the last card the finger reached but cannot clear an untouched card from the count.

These runs used the same signed-in realme, the isolated release app, T3 vertical pans from (735, 1085) and Android gfxinfo reset before each pan. The motion samples used scrcpy at up to 60 fps. D and E used the first revision with a linear projection. A 233 ms gap from native drag end to the reveal marker in both samples prompted a second revision with velocity-dependent braking.

| Run | Pan in pixels / ms | Revealed dp / row dp | Target / measured offset in dp | Drag end to reveal | Reveal to matching first row | Missed frames | Frame p95 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| B1, earlier release | 430 / 860 | 128 / 128 | 0 / no delayed sample | — | 158 ms | 14/51 | 32 ms |
| D1, short pull | 145 / 430 | 56 / 311 | 256 / 255 | 233 ms | 96 ms | 8/51 | 27 ms |
| E1, through the previous card | 850 / 1150 | 98 / 564 | 466 / 466 | 233 ms | 91 ms | 50/99 | 13 ms |
| F1, revised glide | 850 / 1150 | 114 / 128 | 15 / 14 | 47 ms | 134 ms | 34/84 | 24 ms |
| F2, two rows | 850 / 1150 | 273 / 344 | 71 / 71 | 54 ms | 168 ms | 26/82 | 20 ms |
| G1, short crossing | 335 / 825 | 38 / 128 | 90 / 90 | 30 ms | 123 ms | 32/61 | 25 ms |
| G2, short crossing | 335 / 825 | 19 / 297 | 278 / 278 | 33 ms | 132 ms | 37/54 | 16 ms |
| H1, recording off | 990 / 1100 | 57 / 393 | 336 / 336 | 67 ms | 110 ms | 47/81 | 17 ms |

The F through H runs use the installed arm64 Gradle release, SHA-256 prefix `44235861bb334a49`. F1 changed the external queue from six to five. A background result brought it back to six. F2 then admitted two rows and left four. H1 changed three to two. H2 continued within the same card from 336 to 200 dp and emitted no reveal. It missed 43/71 frame deadlines with p95 of 14 ms and recording off. At the observed 8.3 ms median frame interval, the ordinary scroll inside the card also exceeded budget.

The markers use the app clock. Drag end to reveal includes travel after release and callback scheduling. Reveal to placement checks that the leading row matches, while the preview is already visible. The offset sample runs on a separate 200 ms verification timer. Heights and offsets are rounded independently. These samples have different live media, velocities and incoming batches. They demonstrate position continuity and shorter settling in the tested gestures. They cannot establish a general frame rate improvement or exclude single-frame artifacts.

- [x] Verify crossing zero, releasing below the previous threshold, reversing, interrupting a glide and limiting momentum to rows reached by hand. The 2,697 mobile tests passed with 16,768 assertions. All 16 type tasks, workspace checks, 38 web ranking tests and the architecture consistency check passed.
- [ ] Profile draw command submission and list replacement at 120 Hz on repeatable content. F2 still required 168 ms to confirm list placement. Cover rapid re-grabs before placement with different card heights.

### Seeing the gap before an accurate landing

The January follow-up used the same realme, signed-in For you, density-independent offsets, gfxinfo reset per pan and short scrcpy recordings at 1280 px on the long side. The phone remained in the separate ASM Performance package. A matching offset only checks the final scroll position.

- In run A the first row matched, and the requested and measured offset were both 271 dp. Two captured frames still showed a gray rectangle where a decoded photo had been. C showed a similar gap on a grid of photos. The marker delay from reveal to placement was 140 ms on A and 219 ms on C.
- With a temporary Android cover in place, E still showed a blank region while the finger was down. After release the app admitted two cards, took 192 ms to report placement and landed at exactly 510 dp. Removing the strip's child rejection alone left another blank region in I, with an exact 611 dp landing. These intermediate builds were rejected.
- The next version clips in viewport coordinates, places the nearest row against the prior visible post and draws each exposed child into the same canvas. The real list stops translating when it receives the rows. During the first layout callbacks the previously keyed cards cover only their own visible suffix. New touch input releases the cover. A short pair of posts can expand the prepared window without moving the first visible row.
- Drawing individual child views still produced a blank band on the third consecutive pull O. Runs M and N had accurate landings at 69 and 95 dp. O also landed at the expected 6 dp. The recording showed why offset success was insufficient. Android's ExpoView inherits a horizontal LinearLayout. Both the viewport and its strip now leave child placement to Fabric instead of laying those rows out horizontally a second time.

For the image check, decode every captured frame to a 145 × 320 grayscale raster. In rows 96–239, scan columns 2–141 for the longest vertical stretch whose pixels are all at least 202. A stretch of 35 rows or longer flags a light blank band for visual inspection. White artwork can cause false positives. A narrow gap or a colored placeholder can go undetected. E reached 123 rows across the light page, and O reached 118 rows for a final card with just 14 rows of uninterrupted light background. O had 41 flagged frames out of 104. The test never stores the content or identities in the report.

| Sample | Finger travel in px / duration in ms | Queue before → after | Requested / measured dp | Reveal to matching row | Missed deadlines | Frame p95 | Frames flagged for review |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Q | 1370 / 1020 | 4 → 2 | 196 / 196 | 134 ms | 22/79 | 22 ms | 0/92 |
| R | 1320 / 1150 | 2 → 0 | 243 / 243 | 159 ms | 38/88 | 21 ms | 0/116 |
| T | 1370 / 1000 | 4 → 3, then 2 | 166 / 166 | 63 ms | 23/158 | 13 ms | 0/163 |
| U | 1310 / 1090 | 2 → 1 | 52 / 52 | 93 ms | 21/81 | 16 ms | 0/105 |
| V | 1390 / 1050 | 1 → 0 | 0 / 0 on drag end | 107 ms | 7/29 | 36 ms | 0/56 |

Q and R used the corrected renderer on APK SHA-256 prefix `79de1b22d66e3397`. T through W used the same renderer with the final request scheduling changes on `99a8f324f5bf4802`, version code 1000827. T followed a process relaunch. Restoration matched the saved row at index zero and its 81 dp inset before the first pull. T revealed one external row. The extra world candidate left the live queue between gestures, so the change from four to two does not represent two posts read. V exhausted a 128 dp row and needed no delayed offset correction. The marker interval measures React placement after release, not how long the user waited to see the preview.

The five pulls produced zero large light-band detections in 532 captured frames. Sampling the recordings also showed the adjacent content moving into view. Recorded frames and Android rendered frames are different populations. The 36 ms p95 on the short last pull and the deadline misses still warrant work on pacing. This is not a claim of sustained 120 Hz. Plain refresh after clearing the queue is separate. S flagged one frame out of 285 during a reload. W on the final build flagged none out of 301, with 8/190 janky frames and 14 ms p95.

### Warm feeds and background activity

- On the signed-in phone the final build logged a cache hit for both Gusts personalized and Explore For you on entry. A prior run logged both destinations becoming ready 815 ms apart. Those markers establish data reuse. They do not measure first video frame or guarantee a hit on an expired page.
- Give Home and its neighbouring timelines priority. When the app is active and online, schedule one idle read at a time for the remembered destinations. Reuse the Explore cache with its 30 minute freshness window. Limit the in-memory native Gusts cache to three first pages for two minutes with viewer, endpoint, network settings and tab in the key. Skip offscreen players, deep-link substitution, searches and people results.
- Reuse fresh Home neighbours for 30 seconds. Visible feeds share change events. Coalesce bursts and avoid another immediate read on connection. The federated safety check remains at 120–130 seconds when active. Following in Gusts no longer needs a 45 second timer. Verify disconnect, reconnect and account changes when testing a new provider.
- The matching web changes keep a speculative native read separate from a served page. A verified impression admits the prefetched post to served history. Local tests covered receipt checking and duplicate handling. These server changes have not been deployed. The phone runs verify client reuse only.
- Recheck with a cold cache, a different account, and rapid reversal during a large photo reveal. Trace the short final pull separately from ordinary refresh. Keep the light-band scan and the offset checks together. This device run covers Android only.
