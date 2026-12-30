# Shared server and delivery audit

Scope covers the checked-out dedcdc4f5 messaging routes, authentication service, database reads, Redis, queue producer and client failure handling. File references are relative to the repository root. The timing observations come from [the benchmark report](../chat-latency.md). No production logs or infrastructure settings were available to this review.

## P0. Temporary auth service failures can become terminal mobile failures

**Confirmed defect.** `apps/web/src/lib/auth/session.ts:28–56,80–104` distinguishes a session, a throttle with Retry-After, and an unavailable auth service. Its convenience wrapper then converts both transient failures to null. This creates two incompatible responses to the same dependency failure.

| Auth service result | Conversation list | Identity, lifecycle, detail, transcript, thread stream |
| --- | --- | --- |
| Authenticated | Continue | Continue |
| No valid session | 401 | 401 |
| 429 | 429 with valid Retry-After when provided | 401 |
| 5xx or transport exception | 503 | 401 |

The list calls `apps/web/src/lib/auth/read-viewer.ts:9–31` at `apps/web/src/app/api/messages/conversations/route.ts:311–315`. The other reads use the nullable wrapper. See `apps/web/src/app/api/messages/identity/route.ts:80–85` and the files beneath `apps/web/src/app/api/messages/conversations/[id]/` in `lifecycle/route.ts:46–53`, `route.ts:16–19`, `messages/route.ts:266–273` and `stream/route.ts:45–49`.

On Android, `apps/mobile/src/features/messages/lib/read-retry.ts:11–30` retries typed throttling, server failures, network failures and timeouts. A 401 misses that recovery path. Worse, `apps/mobile/src/features/messages/lib/realtime.ts:291–320` stops the stream and calls the unauthorized hook for a 401. The thread passes a sign-out callback in `apps/mobile/src/features/messages/state/use-messages-data.ts:894–905`. Thus an upstream throttle on a valid stream handshake can trigger sign-out. The benchmark did not establish that sign-out actually occurred. A lifecycle GET alone does not invoke that callback.

**Why the deployed 429 and 401 could coincide.** A credentialed API request makes a no-store auth lookup. The internal auth path forwards trusted client IP information (`apps/web/src/lib/auth/auth-internal.ts:66–80`). The auth service runs its security check before routing the session lookup (`apps/auth/src/http/index.ts:254–265,282–284,382–403`). The burst check precedes session-aware limits and includes get-session. Defaults are 30 requests per IP in five seconds, configurable via environment (`apps/auth/src/security/config.ts:21–30,91–98`, `security/index.ts:453–472` in the same source tree). The web proxy independently budgets ordinary API requests at 240 per IP per minute (`apps/web/src/proxy.ts:427–433`, `apps/web/src/lib/security/api-security.ts:27–28,92–105,145–170`). Auth concurrency saturation can also return 429 (`apps/auth/src/server.ts:86–97`). The paired response codes fit the defect, but do not identify which limiter fired. The measured 401 was on web. No equivalent Android HTTP trace was captured.

**First change.** Apply the result-preserving session helper consistently, including stream handshakes, and distinguish unavailable auth from rejected credentials. Bound auth fetch duration and preserve failure as 503. Keep access denied throughout failure. Check a valid, a revoked and a temporarily unresolvable session across each route, including an Android test asserting no sign-out for temporary failure. Correlate client request ID, guard bucket, auth lookup status, route status and retry interval before changing any limits. Do not introduce a cross-request session cache that delays revocation.

## P1. A committed send waits for notification infrastructure before realtime delivery

In `apps/web/src/app/api/messages/conversations/[id]/messages/route.ts:575–730`, session lookup, two rate checks, conversation validation, safety checks and the next index precede the write. The transaction at lines 755–902 rechecks mutable authorization under lock, validates lifecycle state, writes the message and records changes. Keep those atomic checks. The important avoidable dependency is after the commit.

Lines 934–1013 launch search work asynchronously but then await message hydration, unread counter updates, recipient push enqueue, conversation publish and member activity publish in order. The slowest pending push enqueue can block publication and the HTTP acknowledgement. Catching a rejected promise does nothing while that promise remains pending. The push producer looks up each job before adding it (`packages/db/queue.ts:325–339,368–380`). Its queue connection specifies `maxRetriesPerRequest: null` without a caller deadline (`packages/db/queue.ts:15–17,59–74`). The separate Redis client's 3 s command timeout in `packages/db/src/redis.ts:13–18` does not apply to that queue connection. The producer waits for queue operations, not actual push delivery.

The local POST median was 23.59–27.83 ms by test client. The deployed text POST took 1,109 ms over HTTP. Neither figure isolates queue wait. Test with a delayed push producer and a committed message. Publish the durable change promptly and move notification dispatch to durable, idempotent background work with bounded producer waits. Preserve retry safety and unread consistency. Verify recipient change replay even if publication fails.

## P2. Repeated opens and refreshes multiply server work

The lifecycle snapshot checks membership then reads conversation state, fetches notices and active session in parallel, then obtains the database clock (`packages/db/src/messages/lifecycle.ts:140–181`). The direct detail and transcript routes independently call `getConversationForUser` (`apps/web/src/lib/messages/server.ts:203–227`). Detail also loads keys and the sender count, while history separately hydrates reaction summaries. The list loads a conversation page then membership history, block relations and conditional unread aggregates (`apps/web/src/app/api/messages/conversations/route.ts:379–415,490–500`). Redundant refreshes therefore amplify authenticated requests and database work. Coalesce same-viewer in-flight detail reads first. Measure database statement counts and pool wait before changing indexes or combining queries. A local route-only benchmark cannot establish production database saturation.

## Verification

Ran `bun test --isolate apps/web/src/lib/auth/session-check.test.ts apps/web/src/lib/auth/read-viewer.test.ts apps/mobile/src/features/messages/lib/realtime-transport.test.ts apps/mobile/src/features/messages/lib/read-retry.test.ts`. All 16 tests passed, with 50 assertions. The nullable 429 behavior is explicitly exercised in `apps/web/src/lib/auth/session-check.test.ts:27,43`. These tests verify the component behavior. They do not cover the cross-service failure sequence end to end.
