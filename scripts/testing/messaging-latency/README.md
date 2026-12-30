# Messaging latency audit

**Fix Android recovery first.** The client can wait indefinitely before mounting its transcript. Once mounted, it can miss a creation, skip an explicit catch-up read and display an empty greeting on failure. These are separate defects. The backend also converts some recoverable auth failures into a response the native stream treats as a reason to sign out. A faster database alone would leave all of those behaviors intact.

This pstack review follows the messaging paths in the checkout based on `dedcdc4f5`, the published Android 0.6.42 client and the local benchmark harness. It covers ordinary DMs, shared Den paths, the inbox, lifecycle and membership checks, history, realtime delivery, attachment upload and display, session handling and the message write path. It does not claim coverage of every repository file, every community feature or every production service configuration. The [measurements](../chat-latency.md) came from a single browser and a single Android phone. No production request logs were available to correlate with those traces.

## Findings in priority order

| Order | Finding | Evidence | Detail |
| --- | --- | --- | --- |
| 1 | The native opening screen has no bounded recovery for missing options or a stalled lifecycle read. | Direct code path and hanging transport probe. Opening screen observed for 62 s. | [Android startup](01-native.md) |
| 2 | Some upstream 429 and 503 results become 401. A thread stream 401 invokes the mobile sign-out callback. | Session unit tests and isolated stream probe. Exact production auth result unknown. | [Server and auth](04-server.md) |
| 3 | The native app can drop a live arrival and skip the read meant to repair the gap. | Store and mounted hook reproductions. | [Delivery](01-native.md) |
| 4 | Native send repeats a detail read. A failed reservation can also force two extra requests on every subsequent send. | Counting transport and three consecutive reproduced conflicts. | [Send](01-native.md) |
| 5 | Native images can stay on a placeholder without a usable source. Web spent about 15 s before the image request reached the network. | Source tests and browser timings. Native request start was never confirmed. | [Media](03-media.md) |
| 6 | Web serializes chat entry and sends, then refreshes overlapping data. Server confirmation can wait on notification enqueue. | Component boundaries, deployed waterfall and server call order. | [Web](02-web.md) and [server](04-server.md) |

### What the traces establish

On Android, the post-login inbox initially failed. It later recovered. The repeat-open screen specifically comes from the lifecycle boundary. At that point the thread's history loader cannot be the active blocker because it has not mounted. Authentication, snapshot transport, repeated cancellation and cache cleanup remain distinct possible triggers. The later error banner is a different screen. It combines several failure conditions, and its empty greeting does not establish that history was deleted.

The new photo was successfully posted on web. Android did not show a verified copy during the observation window. A chat with no active stream can wait for a 60-second poll. A pending image can also be an older row. Treat the 49 seconds as an unsuccessful same-account sync observation, not image download time.

Web took a median 2.80 s to show known plaintext across five reloads. The history request consistently followed settings completion. In one text send, the pending row appeared within 41 ms while the settings and send requests took 1.64 s through acknowledgement. For the tiny JPEG, over 15 s elapsed before network start on three observations. Prioritize isolating browser scheduling before resizing or recompressing the image.

### Benchmark correction

The earlier native local benchmark counts three serial requests because it bypasses the composer's key preparation. The normal screen path is **detail → detail refresh → lifecycle → POST**, before recovery or retries. The client timings under Bun are useful for transport comparisons but do not measure sender experience on a phone. No successful native send timing was captured on the device. See [verification and runnable probes](05-verification.md).

## Recommended repair sequence

1. Preserve transient auth status through every route and verify session invalidation before sign-out. Return a bounded retry state for failed cookie, lifecycle and cache operations. Log how long each stage took, which stage stopped and whether it was cancelled. Continue denying access when authorization is uncertain.
2. Make one native owner responsible for transcript freshness. Show authorized cached data when safe. Reserve the greeting for confirmed empty history. Buffer early arrivals, force post-subscription reconciliation, and keep receipt failures separate from history failures.
3. Share fresh detail across key preparation and receipt hydration. Reconcile outstanding reservations with server acknowledgements, preserve a stable logical message ID across retries and present pending sends immediately. Test membership changes and ambiguous commits before rollout.
4. Give image placeholders explicit wait and failure states. Time avatar, inline and fullscreen media separately. Reproduce visible-image priority changes under controlled browser conditions. Investigate missing originals separately.
5. Reduce redundant refreshes and give notification work a durable handoff outside the critical confirmation path. Preserve transaction checks. Measure each stage before changing limits or adding caches.

## How to verify a fix

Repeat cold sign-in, repeat open and process restart separately on a physical Android release. Record tap, lifecycle start and end, first ciphertext page, first readable row, first realtime greeting, image source readiness and actual display. For sends record pending row, acknowledgement and second-device visibility independently. Associate these with opaque request IDs, route categories and status codes. Exclude text, photos, cookies, conversation identifiers and key material.

Inject a never-resolving snapshot, a revoked session, a transient throttle, a disconnect during a warm remount, a creation before page one, and a commit followed by a dropped acknowledgement. Assert bounded error or success, no stale private data, no lost arrival, no false sign-out and no duplicate send. Repeat the [local controls](05-verification.md) and record failures alongside latency distributions. The 200 selected tests passed on the current code. The additional probes demonstrate coverage gaps.
