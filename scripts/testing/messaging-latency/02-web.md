# Web loading, sending and contention

## Cold navigation adds a serial dependency

[MessageThread](../../../apps/web/src/components/messages/message-thread.tsx#L567) mounts the normal thread inside ChatLifecycleBoundary. [The boundary](../../../apps/web/src/components/messages/chat-lifecycle-context.tsx#L66) fetches session and retention state, retries twice and polls every five seconds until connected, then normally every 30 seconds. Lines 80–129 block on local history clearance when required. Lines 371–406 withhold the children without a snapshot or during a pending clear. A [direct fetch](../../../apps/web/src/lib/messages/lifecycle-client.ts#L16) has cancellation support but no independent end-to-end deadline here. Already cached snapshots can change that path.

Only after mount does the [thread](../../../apps/web/src/components/messages/message-thread.tsx#L1004) start detail, history and membership-event queries. On five production reloads the first transcript GET began 6–9 ms after the successful lifecycle GET finished. The trace and component boundary agree. The successful lifecycle reads alone took 505–1,117 ms. The measured median to visible plaintext was 2,799 ms. These were signed-in reloads, not first installation. Page navigation, identity and other requests overlap, so adding all spans would double-count time.

The [history query](../../../apps/web/src/components/messages/use-conversation-history.ts#L39) requests 100 rows with a 30-second freshness window. The web benchmark calls fetchMessages without a limit on a 20-row fixture. Its times do not include mounting the thread, key preparation or rendering. A separate route benchmark reads 30 rows. Neither reproduces the web screen's initial query shape.

The [event route](../../../apps/web/src/app/api/messages/conversations/%5Bid%5D/events/route.ts#L21) authenticates and resolves the conversation even when a DM will always return an empty events array. The thread intentionally starts it before type is known. When the list already identifies a DM, suppress that request. When type is unknown, include the type or initial events in an authorized bootstrap response. Keep active Den membership updates intact.

## Invalidation multiplies already expensive reads

The [lifecycle event subscription](../../../apps/web/src/components/messages/chat-lifecycle-context.tsx#L131) calls refresh on the initial appearance signal sent by [the server](../../../apps/web/src/app/api/messages/conversations/%5Bid%5D/lifecycle/stream/route.ts#L114). A refresh can overlap or follow the mount query. The initial production open showed two lifecycle requests and two history requests. The trace cannot attribute every repeated call to this one signal. [Reconnect logic](../../../apps/web/src/components/messages/message-thread.tsx#L4804) intentionally replays missed changes and refreshes stale detail.

After send, [the composer](../../../apps/web/src/components/messages/message-composer.tsx#L426) folds the result and schedules list and detail invalidations. [Read receipts](../../../apps/web/src/components/messages/message-thread.tsx#L4096) independently invalidate the list and unread count. The live text send produced four list GET starts within 0.7 s. Individual invalidations may be deduplicated or cancelled. Capture caller, reason, query key category and completion before assigning a count to any one source. Centralize refresh scheduling per viewer and conversation. Fold authoritative updates immediately, coalesce overlapping refreshes, then run one follow-up if a later event invalidated the result. Do not discard reconnect or revocation updates.

## Optimistic presentation obscures confirmation time

[The composer](../../../apps/web/src/components/messages/message-composer.tsx#L318) can create an optimistic row with a stable ID before key checks. The [web key helper](../../../apps/web/src/lib/messages/client.ts#L2960) checks the cached conversation and requests fresh detail if needed. [The send helper](../../../apps/web/src/lib/messages/client.ts#L1578) reads lifecycle after encryption and only then POSTs. The deployed row was visible within 41 ms, while the lifecycle-to-acknowledgement interval was 1,640 ms in one text trial. The lifecycle GET itself cost 528 ms. This illustrates a serial network dependency. It does not prove database or encryption cost.

Preserve authoritative checks at commit. Consider reusing an already verified lifecycle version for ordinary sends only when the server can reject stale state safely and no side effect is possible before revalidation. Make a conflict refresh explicit. Keep pending, acknowledged and failed states distinct.

## Images

See [media analysis](03-media.md). The strongest evidence is the measured 15 s **before** network start. Chromium's [resource scheduler](https://chromium.googlesource.com/chromium/src/+/main/services/network/resource_scheduler/resource_scheduler.cc#916) distinguishes delayable requests and has a configurable queue-age escape. Protocol, priority support and network quality affect the decision. This is a possible mechanism, not evidence that this exact configuration ran in the deployed browser. A browser network log showing the scheduling reason or a controlled priority comparison is needed. Neither a backend-only benchmark nor a small JPEG alone resolves that question.
