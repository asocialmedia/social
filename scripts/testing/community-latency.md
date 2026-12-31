# Community loading and chat performance

Baseline on perf/messages-communities-optimization at c1ab5904e. The deployed build may differ from this checkout. No posts or messages were sent to a live community. Signed-in reads can update visits and read state.

## Deployed screens

Five successful trials per action on the public asocialmedia community and its General channel. All figures are milliseconds. These are different devices, account states and entry points. Compare each row to itself in future runs.

| Android 0.6.42, signed in | Median visibility interval | Earliest lower to latest upper bound |
| --- | --: | --: |
| Process restart to directory card | 4157–4542 | 3679–5671 |
| Process restart to community post | 4861–5263 | 4529–5585 |
| Process restart to channel message | 3007–3412 | 2920–3710 |
| Directory card tap to post | 1418–1911 | 1329–2055 |
| Open drawer, time only General tap to message | 887–1318 | 825–1612 |
| Android Back to same post | 423–876 | 404–999 |

Android used Asocial_Test, 4 cores, 3584 MB, 720×1560, ARM release under translation on x86_64. Emulator scheduling, storage contention and capture add overhead. Do not extrapolate to a phone. A process restart retained app data, login and disk caches. It includes app startup and routing. It does not measure a fresh install.

To repeat, use a disposable signed-in emulator and capture a settled reference for each target. Force-stop cc.asocialmedia.mobile before each direct launch. Use am start with VIEW for asocialmedia://communities, asocialmedia://a/asocialmedia and the General channel deep link. For warm trials locate the card or channel with the accessibility tree before timing the tap. Start a monotonic clock immediately before the ADB action. Sample raw screencaps until the target card text, specific post or message matches its grayscale reference above 0.90 normalized correlation. Require absence beforehand and verify again after 600 ms. Bound visibility by the start of the last negative capture and end of the first positive one. Report medians of the endpoints separately. Capture typically takes 160–220 ms. Repeat on a physical release build with in-app timestamps before setting device targets.

| Chrome guest, 1400×900 | Median | Min–max | Median data request start / duration |
| --- | --: | --: | --: |
| Fresh directory to first community card | 2018 | 1997–2766 | 1650 / 335 |
| Fresh community URL to first post | 3234 | 2102–4190 | 2734 / 439 |
| First General click to message | 1235 | 1006–1803 | 843 / 351 |
| Back to posts by link | 66 | 51–71 | — |
| Return to channel by link | 40 | 37–58 | — |
| Direct channel navigation in same context | 1014 | 894–1061 | 515 / 365 |

Chrome used five new contexts in one browser with cache enabled. The timer starts at navigation or link activation after opening the sidebar. It ends one animation frame after a nonempty matching row is visible in the viewport. This excludes full media decode and interactive readiness. Request times come from completed Resource Timing entries at that point. A dash allows for background work. Medians are independent. No same-origin HTTP errors were observed during the 25 feed and channel actions. Four of five directory trials recorded twelve 404s each. Three diagnostic visits identified /api/media/lemmy image requests as the failing resource. Cards still rendered.

## Text send and history controls

Run from the repository root with local disposable Postgres and Redis test infrastructure and Chrome installed. Set CHROME_PATH if needed. The web commands read the deployed public site. The chat commands use loopback and disposable users.

```sh
bun scripts/testing/community-web-latency.ts --directory
bun scripts/testing/community-web-latency.ts
bun scripts/testing/community-chat-latency.ts
ASM_BENCH_RTT_MS=300 bun scripts/testing/community-chat-latency.ts
```

| Client and added delay per request | POST to parsed acknowledgement | GET latest 50 | POST handler entry to second member stream |
| --- | --: | --: | --: |
| Mobile API under Bun, 0 | 21.28 | 11.54 | 20.53 |
| Chrome fetch, 0 | 23.90 | 11.30 | 21.91 |
| Mobile API under Bun, 300 | 329.95 | 311.62 | 28.19 |
| Chrome fetch, 300 | 332.70 | 315.70 | 29.96 |

Medians in ms, one warm-up and ten measured sends per client per condition, alternating clients after seeding 50 messages. The test uses real route handlers and database writes with mocked sessions. It checks the acknowledgement, unique ID, latest history including the preceding message and a matching change on the other member's open event stream. The delay is inserted once before each GET or POST handler. The stream timer excludes that delay and recipient transport and rendering. Median POST handlers with the delay were 28.00 and 29.77 ms.

This isolates ordinary text transport. It excludes native UI, browser composer, production authentication, notifications for replies, image loading and recipient paint. The results justify testing immediate local feedback. They cannot establish production send latency or rule out production server contention.

## Fix plan in implementation order

The timings establish where users wait. The code identifies dependencies and failure modes. Native request durations and the frequency of the correctness failures below still need instrumentation.

### 1. P0 • Protect access and establish a device baseline

- Trace launch, route focus, cookie lookup, each request, parsing, first usable row, first scroll, local send feedback, acknowledgement, stream receipt and recipient paint. Record durations, cache status and error classes without message bodies, credentials or private identifiers. Separate process restart, cleared app data, warm and offline cases.
- In apps/web/src/lib/auth/session.ts the nullable session helper collapses temporary 429/503 failures into a missing session. Move community reads, writes and event routes to the status-aware helper. Preserve guest access for actual guests, retry-after and private visibility rules. In mobile community-chat-screen.tsx the stream 401 handler signs out directly. Recheck credentials before signing out. Bound cookie lookup as well as network time, cancel on navigation and surface retryable failures.
- Test temporary auth outages, actual expiry, ban, mature gate, role downgrade and switching accounts mid-load. Never display restricted rows from a previous account or refill invalidated caches from late requests.

### 2. P0 • Make native reconnect reliable

- In apps/mobile/src/features/communities/components/community-chat-screen.tsx, fetchLatest reads one 50-row page and does not drain nextAfterSequence. Reset also calls this incremental path. After failed replay, a long gap can take multiple polls to close and older edits or deletes can stay stale.
- Coalesce stream recovery and polling per room. Drain consecutive pages in bounded batches, yield between batches and resume from the last confirmed cursor. Rebuild the authorized window on reset, retain the reading anchor and distinguish message order from change order. Keep the room generation check. Compare web's bounded catch-up and reset behavior under the same tests.
- Disconnect for 125 messages plus edits and deletes. Force a reset, duplicate and reorder events, change rooms during recovery and revoke access. Require exact agreement with fresh history, no duplicates and no scroll jump.

### 3. P1 • Remove avoidable native waits

- **Channel first.** The native loadPage clears messages and awaits detail, channels, history and threads in one Promise.all. A slow or failed thread list can block a valid transcript. Render as soon as authorization, room identity, thread parent and history are validated. Load optional panels independently with their own retry. Share channel reads across community-navigation-drawer.tsx, landing and room. Reuse safe history by API origin, viewer, community, room and anchor. Start fetch on clear navigation intent and subscribe from the validated snapshot cursor.
- **Feed and directory.** community-detail-screen.tsx starts detail and posts independently but gates rendering on detail even with cached posts. Reuse public card metadata for the header, start detail and posts on intent and refresh eligible entries in community-page-cache.ts. Preserve filter, sort, viewer and access boundaries. Profile communities-screen.tsx startup and defer nonessential inbox, quota and federated work if it competes with first cards.
- Inject five-second delays and errors in optional calls. Verify authorized history still appears, panels recover independently, rapid navigation cancels stale work and the same card or room does not trigger duplicate foreground requests.

### 4. P1 • Start web reads earlier and fix directory media

- The first posts request started 2.73 s into a 3.23 s median load. The first channel request started 843 ms after clicking. Trace routing, workspace access, bundle execution and mount separately. Inspect the workspace layout under apps/web/src/app/(main)/a/[slug]/(workspace), community-feed.tsx, community-chat.tsx and client-communities.tsx. Account for the shared workspace access cache. Keep access checks mandatory and defer independent statistics and side panels.
- Start directory and first-page reads during authorized route loading or on navigation intent. Seed the existing client cache once with matching guest or viewer keys. Avoid refetch on mount. Verify direct links, default channel redirect, back and return.
- In apps/web/src/app/api/media/lemmy/route.ts multiple failure stages intentionally return 404. Inspect existing lemmy.media stage, reason and queue metrics before changing the proxy. Distinguish unavailable sources from overload, deduplicate requests, lazy-load offscreen images and use stable fallback artwork. Retain validation and revalidation. Test missing thumbnails and slow upstreams without delaying cards.

### 5. P1 • Show sends immediately on both clients

- Both composers keep pending state but normally wait for a server response or live event to insert the message. Show a distinct sending row locally, reconcile by stable client ID and server ID whichever arrives first and reuse the ID on retry. Preserve edits to the next draft, replies, stickers and anchored reading position. Show failures and slow-mode waits explicitly.
- Test both event orders, lost acknowledgement, reconnect, 429, blocked writes and room switches. Verify one durable row and one visible copy per recipient. Time real composer tap to pending, confirmed and second-device paint using a dedicated test community.

### 6. P2 • Profile the server before changing write ordering

- Measure route and service access reads, hydration, commit, notification enqueue and Redis publish in packages/db/src/communities/chat.ts. Keep final transactional permission checks. Profile large rooms, thread replies and mention fan-out separately. Ordinary text did not exercise notification-heavy paths.
- If enqueue delays publication, move work behind a durable transactional handoff with retries and idempotency. Prove recovery on worker crash and Redis interruption before rollout. Avoid cross-request permission caching.

## Proposed release gates

Run at least 30 trials per condition on the same physical Android release device and signed-in and guest Chrome, plus the emulator control. Track median, p95, failed trials, dropped frames, requests and bytes. Use the same fixture, network and cache state before and after each change.

- Target at least 30% lower median first content on native directory, feed and channel opens. Preserve or improve p95 against a matched baseline.
- Halve web median time to start the first data request and keep warm web returns below 100 ms median.
- Target p95 local pending feedback below 100 ms even with 300 ms injected delay. No lost or duplicate messages, authorization leaks or false sign-outs.
- Roll out each change independently behind a switch. Revert on access or delivery failures, rising error rates or sustained p95 regressions. Compare production read-only timings and opt-in test-room delivery before expanding.
