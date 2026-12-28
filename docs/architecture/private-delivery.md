# Private delivery

See the [private delivery flow](private-delivery.svg) and [ordinary message history](encrypted-messages.svg).

## What changes for members

- A DM or Den can keep ordinary delivery. Opening the private inbox leaves existing messages intact.
- Moving to private-only delivery requires every active member to approve the same membership within five minutes. Members can withdraw before the final approval. The final approval commits the change permanently. DMs use Proteus (delivery version 1) and Dens use MLS (version 2).
- Existing message bodies and key wraps stay in place. Ordinary history retains its server recovery and search exposure. A private inbox does not retroactively protect those messages.
- Private community threads have a separate invited roster and MLS state. Ordinary channel history and moderation remain separate.

## Services and trust boundaries

Web checks the session and room membership. PostgreSQL records consent, the delivery version and deletion deadlines. Web talks to the relay and directory over Unix sockets. Each service owns a separate SQLite database. Web has no direct access to either database.

Web forwards signed device enrollment requests to the relay. During device lookup, Web requests proofs from the directory. The relay stores encrypted packets and maintains a journal of device changes. The directory reads this journal and serves signed device records and proofs. Clients verify proofs against the directory public key pinned at build time. The directory keeps signing keys separate from Web.

## Account deletion

The account deletion worker sends a time-limited erasure proof through Web. Web checks authorization and the deletion deadline. The relay verifies the proof, erases the data and signs a receipt. The worker requires a matching receipt before completing deletion and retries pending requests.

See the [security runbook](../../services/security/README.md) for key rotation and recovery.
