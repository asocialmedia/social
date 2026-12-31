# Private standbys

Alpha hosts the queue and state Redis standbys. Set QUEUE_HOST and STATE_HOST to the existing internal tunnel names on Alpha and QUEUE_AUTH and STATE_AUTH to their respective Redis secrets. No service publishes a port. Only local clients inside each container can read the replicated keys. The cache is disposable. If a primary grows toward a replica memory limit, increase the limit before relying on that replica for recovery.

Beta is the intended PostgreSQL standby host. PG_PRIVATE_LINK must be the private service link to port 15432. Use a separate asm_standby role with LOGIN and REPLICATION, no administrative rights, and a high-entropy alphanumeric PG_REPLICATION_PASSWORD. Verify the source address observed on Alpha and restrict replication to that private source and role with SCRAM authentication. Do not grant replication to application users. Verify the tunnel identity before using it. The service refuses to initialize over an incomplete copy and refuses to start a promoted database as a standby. No persistent replication slot is held. Re-seed from a verified backup if the source has already recycled required WAL.

Before failover, verify Redis replication offsets and the PostgreSQL WAL receiver and replay position. A healthy process alone does not establish zero lag. Fence the old writer, stop incoming writes, promote exactly one verified copy, configure private authenticated access, and change application routes before resuming traffic. The standby Compose commands explicitly configure follower mode. Replace them before restarting a promoted service. Never promote on a failed network probe alone.

Run `bash scripts/testing/operations/recovery-drill.sh` with local PostgreSQL 19 and Redis tools. The drill runs the Compose bootstrap commands in temporary directories on random loopback ports, verifies replicated writes and promotes disposable instances. It never contacts production.

## Web and object storage

Configure the optional GitHub Actions secret DOKPLOY_WEB_STANDBY_APP_ID only for a private Docker application named ASM Web Standby on Alpha. Wire local database, authentication, object storage and telemetry addresses. Test the private protocols route and shared Redis endpoints before enabling releases. The release job sends the primary GHCR digest to that target and refuses a public domain. No route is switched by CI.

The media copy runs on Beta. Supply MEDIA_LINK as the private service link hostname and a dedicated MEDIA_READ_KEY and MEDIA_READ_SECRET restricted to listing and reading uploads and avatars. Do not use the storage root account. The copy retains objects deleted at the source. Set a retention and erasure policy before enabling it. It does not preserve object versions, ACLs or metadata. Check capacity before the first sync and verify a sample restore separately. The free-space check runs between buckets, so provision a dedicated volume with a quota.
