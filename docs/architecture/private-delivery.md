# Private delivery

See the [private delivery flow](private-delivery.svg) and [ordinary message history](encrypted-messages.svg).

## What changes for members

- A DM or Den can keep ordinary delivery. Opening the private inbox leaves existing messages intact.
- Moving to private-only delivery requires every active member to approve the same membership within five minutes. Members can withdraw before the final approval. The final approval commits the change permanently. DMs use Proteus (delivery version 1) and Dens use MLS (version 2).
- Existing message bodies and key wraps stay in place. Ordinary history retains its server recovery and search exposure. A private inbox does not retroactively protect those messages.
- Private community threads have a separate invited roster and MLS state. Web and native show device controls only for eligible builds after the server confirms the viewer belongs to the invited roster. Ordinary channel history and moderation remain separate.

## Services and trust boundaries

Web checks the session and room membership. PostgreSQL records consent, the delivery version and deletion deadlines. Web talks to the relay and directory over Unix sockets. Each service owns a separate SQLite database. Web has no direct access to either database.

Web forwards signed device enrollment requests to the relay. During device lookup, Web requests proofs from the directory. The relay stores encrypted packets and maintains a journal of device changes. The directory reads this journal and serves signed device records and proofs. Clients verify proofs against the directory public key pinned at build time. The directory keeps signing keys separate from Web.

## Account deletion

The account deletion worker sends a time-limited erasure proof through Web. Web checks authorization and the deletion deadline. The relay verifies the proof, erases the data and signs a receipt. The worker requires a matching receipt before completing deletion and retries pending requests.

See the [security runbook](../../services/security/README.md) for key rotation and recovery.

## Ordinary message history

Web bounds the session lookup to eight seconds. Messaging routes deny access during an auth outage with 503 and preserve a throttle as 429 with a valid retry interval when available. Missing or revoked credentials return 401. A native thread revalidates the session before retrying a refused stream. Closing a thread cancels outstanding recovery.

On a cold web open, the browser can request settings, conversation detail and encrypted history together. The initial detail and page stay outside the query cache until settings succeed. Clear history, active incognito or private delivery discards those staged results. After reading the session cookie, native also starts those requests together. It skips the history request when the in-memory page is still fresh. Each opening owns its pending responses. Only the same session and API origin can consume them, once, after authorization. A failed access check, clear, incognito session or private delivery discards them. A clear also blocks rendering until the local purge finishes. The newest readable row can appear while earlier rows finish. Each stage has a deadline and failed reads offer retry.

The native screen uses fresh detail for receipts and key preparation. A competing repair requires a new read. The transcript keeps early live arrivals in memory, merges them with the first page by ID and revision and catches up after subscription or reconnect. A disk snapshot cannot replace a newer network page. Ordinary authenticated photos can use smaller derivatives in the transcript. Fullscreen originals and view-once grants remain separate.

For ordinary sends a recent verified retention version can accompany the ciphertext. The server still checks the active membership and delivery settings at commit. A native composer retry of an unchanged draft keeps its message ID. The server scopes a replay to the same sender and conversation. A pending preview is local and carries no receipt. After commit, Web updates unread counts and starts push enqueue alongside realtime publication. Next tracks the push task beyond the response. Push remains best effort until queue acceptance. Committed messages and their change records survive notification failure.

Native keeps failed ordinary submissions in session memory, separate from the next saved draft. Reopening a conversation restores Retry. On sign-out, the app uses the departing session cookie to request discard of owned uploads from failed submissions for that account and API origin. It skips reused files and media still being sent. Cleanup shares the three-second push unregistration budget. A network failure or timeout can leave uploads behind. Local sign-out still clears pending submissions, and late callbacks cannot restore them.

## Ordinary message receipts

The conversation detail returns the last delivered and read timestamps of each member. For each peer, web and mobile retain the newest position from the detail and realtime events. Web buffers early positions until the active roster arrives and stores confirmed advances in the conversation cache under the viewer and conversation IDs. Reopening refreshes the roster. A late response cannot move receipts backwards within the same membership. A read also implies delivery. The effective position of a group is the earliest confirmed position across all other active members. A missing receipt leaves that state unconfirmed. A member who has left cannot retrieve subsequent peer positions from the detail.

An outgoing bubble shows one check after the server acknowledges sending. Two neutral checks mean delivery. Two accented checks mean every active peer has reached this message. Sending and failed messages keep their own indicators. Incoming messages have no sender receipt. A view-once attachment uses its own opening confirmation. Incognito sessions and private delivery do not infer read status from ordinary conversation receipts.

Verify with isolated members and consecutive messages in the same group. Advance one member, reopen the thread, then advance the remaining member. Check that an older detail response cannot retract a newer receipt. No message text or per-reader telemetry is needed.
