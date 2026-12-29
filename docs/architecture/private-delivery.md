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

## Ordinary message receipts

The conversation detail returns the last delivered and read timestamps of each member. For each peer, web and mobile retain the newest position from the detail and realtime events. Web buffers early positions until the active roster arrives and stores confirmed advances in the conversation cache under the viewer and conversation IDs. Reopening refreshes the roster. A late response cannot move receipts backwards within the same membership. A read also implies delivery. The effective position of a group is the earliest confirmed position across all other active members. A missing receipt leaves that state unconfirmed. A member who has left cannot retrieve subsequent peer positions from the detail.

An outgoing bubble shows one check after the server acknowledges sending. Two neutral checks mean delivery. Two accented checks mean every active peer has reached this message. Sending and failed messages keep their own indicators. Incoming messages have no sender receipt. A view-once attachment uses its own opening confirmation. Incognito sessions and private delivery do not infer read status from ordinary conversation receipts.

Verify with isolated members and consecutive messages in the same group. Advance one member, reopen the thread, then advance the remaining member. Check that an older detail response cannot retract a newer receipt. No message text or per-reader telemetry is needed.
