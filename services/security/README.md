# Security rollout and rollback

This checkout makes no production changes. The existing authentication endpoints, chat keys, ciphertext, wraps, recovery policy and search database remain in place. Apply the additive private delivery migration before deploying these readers. Existing conversations default to version 0.

## Login

1. Deploy the dual readers to every auth, web and standby instance with `AUTH_ARGON2ID_WRITES` unset. Retain a release containing these readers as the rollback target. Check login, session revocation, second factors, password reset and an email verification link on the deployed runtimes.
2. Benchmark login latency and memory at the expected concurrency on Alpha. A local Bun test pinned to two logical CPUs measured about 20 ms per hash in isolation. A legacy migration also pays for password verification. The writer uses the [OWASP Argon2id baseline](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) of 19 MiB, two passes and one lane.
3. Set `AUTH_ARGON2ID_WRITES=true` on a canary after every reader passes. Exercise a disposable old account, sign back in on another instance, then enable remaining writers. Monitor failed logins, memory pressure, latency and deferred upgrades. Only a password sign-in with a new session and a matching canonical credential can upgrade. Passkey, OAuth and separate second-factor completion requests do not carry the password.
4. To stop upgrades, unset the flag. Keep the dual readers. Older scrypt-only releases cannot authenticate upgraded accounts. Keep prior Better Auth secret versions available through pending signup expiry when rotating. A missing key can require manual login after link verification.

Email and username sign-in share the existing IP budgets. Six HTTP 401 responses for the same IP and normalized identifier temporarily limit that pair. Redis uses one-minute buckets, so the wait depends on the bucket boundary. Other identifiers retain their own budgets. Counters use a keyed digest of the target. A Redis outage still permits login.

Run `bun scripts/testing/community/chat-login-latency.ts` on a machine with the repository's integration containers available. The runner uses disposable accounts, compares legacy login with the first upgrade and subsequent logins, and checks encrypted sends and historical reads. It measures service calls with warm pools. Use a separate load test for capacity planning.

## Conversation privacy

The QR code represents a pair of account public keys. Compare the full text on both devices through a trusted channel. A change to a pinned key prompts re-verification. This does not authenticate individual devices or protect against a compromised server. The verification link between accounts is local to that browser.

In conversation search, choose **This device only** before entering a query. Clear the field before switching scopes. This mode uses saved history and cannot return unsaved messages. To keep searches local across chats, turn off **Allow online chat search** under **Activity and recommendations**. The web inbox then filters loaded names and handles on this browser. Search inside a DM or Den uses saved messages. Clear the field after re-enabling online lookup to start a server search. This choice applies to everyone using the browser and leaves server indexing, exports and legacy recovery unchanged. Push notifications now open the inbox. Privacy settings separately control this browser's passive recommendation signals and chat search performance reporting. Clearing native viewing history removes passive recommendation events for the signed-in account and invalidates its profile cache. Explicit actions, network profiles, backups and other stores have separate lifecycles.

When a web chat export is ready, choose **Save an encrypted copy** and paste an age public recipient. Keep the matching private identity offline. Decrypt locally with `age -d -i "$IDENTITY_FILE" -o chat.zip chat.zip.age`. The server prepares the original ZIP and the browser encrypts the download. Browsers without a streaming file picker cap encrypted downloads at 64 MiB. A failure never retries the download in plaintext.

## Local private delivery switch

Apply `20261226T2017_private_delivery_consent` to a disposable database. It adds a delivery version and two nullable approval fields. It leaves password hashes, message bodies, previous key wraps and retention versions unchanged. Deploy the write guards everywhere before testing activation. Keep the gateway disabled on live systems until the release gates have passed.

1. In a disposable DM or Den, verify each participating device and exchange a private test message in both directions. Finish any incognito session and turn off auto-delete before approving. Keep access to a verified device and test recovery first.
2. Open **Check delivery mode** on each verified client. Choose **Allow private delivery only**, then confirm. Each account can withdraw its approval before activation. Approvals expire in five minutes and must match the membership generation, retention version and, for Dens, the exact MLS group.
3. Refresh approvals. The last active member to approve permanently switches the DM to version 1 (Proteus) or the Den to version 2 (MLS). An ordinary send or edit must now fail. Confirm legacy history still opens with the original keys. Prior restrictions for expired content and clients lacking retention support remain in force.
4. Use verified devices for new messages. New Den members need a verified group invitation. The ordinary composer, auto-delete and incognito are unavailable after activation. Community channels retain their existing delivery model. Previous messages retain their original search, export and recovery limitations.

Roll back only to a server release that enforces the version and supports both password formats. If the relay is unavailable, preserve the database and device stores, keep the guards running and restore the relay. Never reset the delivery version or roll back to a writer that ignores it. Disabling private delivery leaves activated chats read-only until a compatible client and gateway are available. There is no automatic fallback. This local test does not establish production readiness or replace independent review.

## Credentials and object storage

Provision separate workload identities in the secret manager. Inject a complete `ASMOB_ACCESS_KEY_ID` and `ASMOB_SECRET_ACCESS_KEY` pair per process. An incomplete pair fails configuration. After checking web upload, multipart completion, downloads, deletion and worker cleanup with scoped identities, set `ASMOB_REQUIRE_SCOPED_CREDENTIALS=true`, remove both legacy root variables and revoke superseded credentials. The flag checks configuration, not the permissions of the supplied keys. Confirm actual permissions with the storage provider. Keep temporary and inference hosts free of storage, database and session secrets.

Use a separate token for each deployment target. Stage replacement values, validate new access, revoke old tokens at their issuer, and confirm the old credentials no longer work. Retire disposable host access when its job ends. Preserve recovery keys outside the deployment system.

### Native push credentials

Mount the worker’s Firebase service account outside the build context and set `FCM_SERVICE_ACCOUNT_FILE` to the absolute path. Use a regular file up to 64 KiB, readable only by its workload. Replace the file atomically during rotation. The worker reloads the account for each batch and discards its cached OAuth token when the key, project or service identity changes.

Use only one source. A missing or invalid explicit file, a relative path, or simultaneous file and inline configuration disables native delivery. Existing `FCM_SERVICE_ACCOUNT_JSON` remains supported. The legacy filename lookup is available only when neither setting exists. Container builds exclude service account files. Deployments that previously copied them into an image need a runtime mount.

## PostgreSQL backups

Generate an age identity on the recovery host and escrow it separately. Only its public recipient belongs on the backup host. Supply libpq connection variables including `PGDATABASE`, a protected password file, a matching pg_dump client, `BACKUP_RECIPIENT` and an upload credential restricted to the backup prefix. Set the AWS CLI endpoint for the intended S3-compatible provider. Schedule `bash scripts/security/backup.sh s3://BUCKET/PREFIX` on a controlled backup host. A local directory also works. Only encrypted bytes are staged and a failed dump stops the upload.

The archive contains a single database. Provision roles, permissions and extensions separately. Restore into an empty isolated database with `set -o pipefail` and `age -d -i "$IDENTITY_FILE" "$ARCHIVE" | pg_restore --single-transaction --no-owner --no-privileges -d "$RESTORE_DATABASE"`. Verify account, message, key and attachment references against known fixtures. Record recovery duration and the latest restored timestamp. Keep the current schedule until an encrypted remote object passes restore and retention checks. Existing backups remain unchanged.

The workflow runs `bash scripts/testing/security/encrypted-restore.sh` with generated keys and synthetic data on disposable PostgreSQL. It also checks wrong-key and truncated-archive failures. Never run this drill against production. Run the existing replication and promotion drill separately with `bash scripts/testing/operations/recovery-drill.sh`.

## Media and classifier mTLS

Run one HAProxy process alongside each workload in its own network namespace. Use a dedicated workload CA bundle in `TRUST_BUNDLE`. Mount only each workload's leaf certificate chain and private key in its own PEM. Restrict the listener to the intended private interface using the same private host and port in `CLASSIFIER_PRIVATE_ADDRESS` on both ends.

- Start the classifier ingress with `haproxy -db -f services/security/classifier-ingress.cfg`, `CLASSIFIER_PEM` with DNS SAN `classifier.internal`, and `CLASSIFIER_LOCAL_PORT=3014`. Block direct network access to the classifier port.
- Start media egress with `haproxy -db -f services/security/media-egress.cfg`, `MEDIA_PEM` with client CN `media.internal`, and a free `MEDIA_PROXY_PORT`. Set `MEDIA_CLASSIFIER_URL` to the corresponding loopback HTTP address. Retain the classifier-specific bearer token.
- Verify the model health read, JPEG classification and JSON promotion batch before shifting traffic. The local drill runs with `bash scripts/testing/security/mtls.sh`. It uses ephemeral certificates and a synthetic classifier. This pair does not provision WireGuard, manage certificate rotation or isolate the other services.

## Release checks

The security workflow runs on pull requests, main and dev pushes, manual dispatch and a weekly schedule. CodeQL needs repository code scanning enabled. Renovate needs its app installed. Review the initial findings before making these jobs required. The existing web and service image index jobs support `SCAN_RELEASE_IMAGES=true` for Syft and Trivy and `SIGN_RELEASE_IMAGES=true` for keyless Cosign on main. Check registry visibility and transparency-log disclosure before signing private images. Signing does not enforce verification at deployment. Neither flag changes production until explicitly enabled.

## Encrypted account export

In web Settings → Privacy, choose **Create export key**. Save the complete private key separately in a password manager. Confirm that you saved it and select **Download encrypted account data**. Each new key applies only to files encrypted for that key. A canceled download can be retried with the same key while the card stays open.

The browser requests the current account's snapshot and encrypts it locally. The download contains profile information, email, birthday, visible active community memberships, network preferences and this browser's two activity sharing choices. It excludes posts, chat messages, provider credentials, device keys and sessions. Switching accounts requires reopening settings. The file is for inspection and cannot sign you in.

To read the JSON on a trusted computer with age installed, put the private key alone on one line in a protected file named `account.key`. In a private directory with no existing `account.json`, run

```sh
umask 077
age --decrypt -i account.key -o account.json asocialmedia-account.json.age
```

The resulting JSON is plaintext. Keep it and the key out of shared folders, logs and source control.

## Optional message backups and device transfer

In web Settings → Security → Message recovery, create a backup only on a trusted device where Messages has already unlocked. Save the generated recovery key in a password manager before downloading the encrypted file. The age file contains the current account identity key and account ID. Store it separately from the recovery key. Restoring requires the signed-in account and matching current public key. A detected change of identity or recovery generation during validation cancels the write. Restore does not change server keys, conversation wraps, or other devices. It cannot undo an identity reset. Protect both items as sensitive account material.

To move an exported conversation, choose **Receive an encrypted chat archive** on the receiving web browser. Leave that panel open. Scan the temporary public key or copy it to the sending device and compare the complete value through a trusted channel. Use it as the age recipient for an encrypted chat export. Transfer the encrypted file, then select it in the receiving panel. The result is a plaintext ZIP on that device. The import limit is 64 MiB. Choose a temporary key for a single transfer or a saved key on a private browser. The browser discards its temporary key after success or when the panel closes. A saved, non-exportable transfer key lives in a separate IndexedDB store per account. It survives logout. Forgetting it or clearing storage prevents reopening those archives after all open copies of the panel are closed. The key is specific to this transfer and does not verify the device for future messaging. The ZIP is independent of the live conversation.

## Database role rehearsal

Run `psql -X -v ON_ERROR_STOP=1 -f services/security/roles.sql` once against a freshly migrated staging database, followed by `psql -X -v ON_ERROR_STOP=1 -f scripts/testing/containers/service-roles.sql`. These group roles cannot log in. PostgreSQL roles are cluster-wide. Existing names cause the transaction to abort. Use dedicated non-owner logins without other memberships and assign only the relevant role. Review inherited and PUBLIC grants separately.

- `asm_auth_runtime` covers credentials, sessions, signup and identity records. Keep web and background worker connections separate. Test provider-specific flows before switching an auth deployment.
- `asm_message_index` is a sensitive legacy indexing role. It can read recovery material and encrypted chats. Keep this job on a trusted host. Exercise each queue operation in staging before switching workers.
- `asm_media_metrics` reads three event columns for aggregate reporting. The full media service needs separate access.
- `asm_backup_reader` reads existing tables and sequences in public and prisma. Recheck grants after migrations. Treat the backup login as sensitive and keep the age private key off the database host.

Keep current runtime logins until each service passes staging tests. No application URL is rewritten by the role script.

## Private ranking workers

Use a dedicated network namespace for each workload. The sample overlay reserves 10.77.42.1–4 for Alpha, Beta, Delta and Temporary. Check for route conflicts first. On each host run `umask 077`, `wg genkey > host.key`, and `wg pubkey < host.key > host.pub`. Exchange only public keys through a trusted administrative channel. The peer inventory for a spoke has this shape.

```json
{
  "beta": { "public": "REPLACE_WITH_BETA_PUBLIC_KEY", "endpoint": "192.0.2.10" }
}
```

On Beta supply the desired spoke names as keys with their own public values. Spoke endpoints can be omitted there. Run `python3 scripts/security/private-network.py delta host.key peers.json staging` with the appropriate hostname and a new output directory. Review the port allowlist in the generated rules. Only Beta can initiate ranking requests to the compute peers. Forwarding is blocked. Install asm.conf and asm.nft with mode 0600 under /etc/wireguard on the staging host. The interface must be named asm. Allow UDP 51820 to Beta. Bring up with `wg-quick up asm` and revert with `wg-quick down asm`. The rules cover this interface only. Block public application listeners independently. Test the isolated namespace drill with `bash scripts/testing/security/private-network.sh` on Linux with WireGuard, iproute2, nftables and user namespaces.

Run `bash scripts/security/run-ranking-worker.sh /path/to/recsys` as a dedicated unprivileged user. Give that account access only to its own mounted token file via `RECSYS_API_TOKEN_FILE`. The launcher clears the inherited environment and binds to loopback. Do not mount database, media, telemetry or authentication secrets on these hosts.

Rust service tokens accept the original variable or a file with the same name plus `_FILE`. Choose just one source. For rotation, deploy the new incoming credential and the prior credential with suffix `_PREVIOUS_FILE` and absolute Unix seconds in `_PREVIOUS_UNTIL`, at most one day ahead. Restart receivers first, switch senders, verify requests, then remove the previous credential. The old value expires without a restart. Secret issuance and deployment still require an external manager. Scheduler per-node settings such as `PREPARE_API_TOKEN_0_FILE` allow separate credentials without a pool-wide token.

Run HAProxy with `services/security/ranking-ingress.cfg` on each worker. Use `RANK_PRIVATE_ADDRESS` set to its overlay IP and port 13015, `RANK_LOCAL_PORT` pointing at recsys or its local rollout proxy, and `RANK_PEM` with a unique DNS SAN. On Beta run a separate `scheduler-egress.cfg` proxy per peer with that same private address, matching `RANK_DNS`, a distinct `RANK_PROXY_PORT` and `SCHEDULER_PEM` with CN scheduler.internal. Set `TRUST_BUNDLE` on both ends to the workload CA file. Point the corresponding scheduler PREPARE_WORKERS origin at the loopback proxy. A worker accepts only the ranking route. Keep real-time work close to Beta.

## Ranking canary

For two local recsys instances on distinct `STABLE_PORT` and `CANDIDATE_PORT`, set `ROLLOUT_PORT` to a third loopback port and `ROLLOUT_SOCKET` to a path inside a dedicated mode 0700 directory. Start HAProxy with `services/security/ranking-rollout.cfg`. The proxy starts on stable. Set `ROLLOUT_TOKEN_FILE` to a mounted token that both instances accept. Run `python3 scripts/security/ranking-rollout.py` on the same host. It checks authenticated synthetic ranks before and during the 5%, 25%, 50% and 100% stages. A failed probe or termination during the rollout restores stable weights if the control socket is available. Manual rollback uses `--rollback` after the controller stops. Proxy restart returns to stable. After acceptance, promote the tested build in deployment configuration. This controller only handles ranking traffic. Run `cargo build --locked -p asm-recsys` then `bash scripts/testing/operations/ranking-rollout.sh` to exercise the failure path locally.

## Pausing server search

Set `MESSAGE_SEARCH_INDEXING_ENABLED=0` on web, general workers and dedicated search workers together. Drain and restart every old worker before relying on the pause. This stops live indexing, backfill, exact counts, new search queue submissions and server search reads. Unread count repair stays active. Existing clients retain ordinary transcript access. Build web with `NEXT_PUBLIC_MESSAGE_SEARCH_SERVER=0` for saved-history search. Global server results and shared-reference queries are unavailable during the pause.

This is a reversible operational pause. Existing terms, queued tasks and durable outbox records remain. Monitor outbox growth. Restoring the default on every instance allows pending history to be indexed again. This setting does not disable automatic recovery, chat exports or community chat storage.

## Local protocol and delivery tests

The web development build has an optional private composer for DMs and Dens. DM participants can each verify up to 16 enrolled browsers. Dens can include up to 16 verified browsers per member and 256 total. Opening it leaves the ordinary composer and historical messages unchanged. Only unanimous consent switches the conversation. Standard production builds hide the entry point and reject the API route. Do not advertise end-to-end encryption for existing conversations.

Both the gateway and the local Rust relay accept exactly one of `ASM_RELAY_TOKEN` and `ASM_RELAY_TOKEN_FILE`. Use 32 to 128 ASCII letters, digits, hyphens or underscores. A file may end in a single newline. To rotate, start the receiver with the new token file, the old file in `ASM_RELAY_TOKEN_PREVIOUS_FILE` and a Unix timestamp in `ASM_RELAY_TOKEN_PREVIOUS_UNTIL` at most 24 hours ahead. Atomically replace the gateway’s file and verify a signed request. The gateway reads it for every authorized command. The receiver stops accepting the old value at the deadline. Remove the old file and previous settings after the switch. Keep previous credentials out of the gateway environment.

For an isolated development environment, build `asm-relay` and run the following from the repository root in a private shell. Use an unused port and a disposable test account. Keep the relay database and credential out of the web root and source control.

```sh
umask 077
export ASM_RELAY_PORT=9781
relay_dir="$(mktemp -d)"
export ASM_RELAY_TOKEN_FILE="$relay_dir/token"
openssl rand -hex 32 >"$ASM_RELAY_TOKEN_FILE"
openssl rand -hex 32 >"$relay_dir/erasure"
export ASM_RELAY_DB="$relay_dir/relay.sqlite"
export NEXT_PUBLIC_SECURE_DELIVERY=1
ASM_RELAY_ERASURE_TOKEN_FILE="$relay_dir/erasure" .cache/cargo/debug/asm-relay &
relay_pid=$!
trap 'kill "$relay_pid" 2>/dev/null || true' EXIT
cd apps/web
bun ../../scripts/development/next-dev.ts --hostname 127.0.0.1
```

Run the account deletion worker on the same loopback host. Pass it the same `ASM_RELAY_PORT` and mount the erasure file at `ASM_RELAY_ERASURE_TOKEN_FILE`. Give that worker no delivery credential. Mount only the delivery file in the web service. The shared development shell above illustrates configuration only. Separate workload identities and mounts must enforce access isolation. The relay rejects overlapping credentials, including previous keys during rotation. The erasure endpoint stays disabled until configured.

When the account deletion deadline passes, the worker checks the accepted request and space ownership before contacting the relay. It releases PostgreSQL locks during the request and checks eligibility again before final deletion. The relay removes device registrations, approvals, inbound ciphertext, download grants and staged uploads. It retains a digest of the erased account ID to prevent re-enrollment and digests of retired public prekeys to prevent reuse. These digests can still be matched to known inputs.

Other people's local copies and encrypted inboxes survive. Sender and device identifiers required to verify outstanding packets remain until the last relay copy is removed. Shared chunks lose the original uploader identifiers and expire on their existing deadline or during cleanup after the last grant and delivery disappear. Event sequence numbers and opaque message IDs preserve cursors and retry handling. Cleanup does not reach offline devices or earlier backups.

A worker with the relay port or an erasure credential configured requires a successful response before finalizing. Missing credentials, conflicting sources and relay outages leave the request pending for retry. An installation with none of these worker settings skips the relay entirely. Configure every deletion worker before enabling a relay. To exercise the lifecycle on a disposable test stack, run the **relay-integration** job in the security workflow.

### Browser sign-out and account removal

Sign-out clears session data, drafts and disposable search indexes. Browser opt-outs for recommendations and search metrics survive. Account-scoped comparison codes and enrolled devices remain available after the same person signs back in. Use a separate browser profile on shared computers. Anyone controlling the browser profile or executing same-origin JavaScript may still use local keys.

A private DM or Den reads existing verification records when opened and moves them to the encrypted history store for that account and device. Older records remain in browser storage until opened. The message reader still accepts the original history format. On sign-out, a remaining verifier-era recovery secret moves to IndexedDB using a non-exportable browser key. If storage fails, the previous copy remains available. Successful recovery migration retires that secret.

Before deleting an account, decrypt any archives that rely on the browser transfer key and make independent encrypted backups. After the server accepts deletion, the requesting browser tries to remove that account’s transfer key, identity, verifier, device seed, encrypted history and pending deliveries. It allows five seconds before redirecting. This is best-effort cleanup. Blocked storage, another open tab, encrypted device files, other browsers, downloaded copies and recipient devices can retain data. Clear this site's data in a dedicated browser profile to remove remaining local state. Clearing all site data also removes other accounts in the same profile.

### Production build rehearsal for selected rooms and wider opt-in

Use an isolated integration database with `ASM_TEST_CONTAINERS=1`, Redis and disposable accounts. Run `ASM_TEST_PILOT=1 ASM_TEST_WITNESS=1 bash scripts/testing/security/secure-delivery.sh` from the workspace root in a disposable checkout. This creates temporary service credentials, builds the web application, then runs it on loopback with the auth service HTTP handler in test mode. Each disposable account signs in with a wrapped scrypt password. The test checks the Argon2id upgrade, exercises the gateway, relay, database and witness with browser cookies and mobile bearer tokens, then checks that signing out revokes access. This does not measure production capacity or test external identity providers. Discard the resulting build because its witness key is temporary.

The production build requires `NEXT_PUBLIC_SECURE_DELIVERY=pilot` and the public P-256 JWK in `NEXT_PUBLIC_ASM_DIRECTORY_KEY` at build time. Set only the public key here. Rebuild to change the pin. The development flag `1` cannot enable a production build.

At runtime set `ASM_DELIVERY_PILOT_ROOM` to one disposable conversation UUID or `ASM_DELIVERY_PILOT_ROOMS` to a comma-separated list of up to 256 distinct UUIDs. Use exactly one setting. Whitespace, empty entries, wildcards, duplicates and malformed IDs disable the pilot. When expanding, include every previously activated room in the new list before restarting any instances. Set `APP_URL` to the exact HTTPS origin with no trailing slash. HTTP is accepted only on 127.0.0.1 for the rehearsal. Preserve Host and Origin through the proxy. Use separate loopback ports and mounted token files for the relay and directory as described below. Keep erasure credentials exclusively with the relay and cleanup worker. The lifecycle response announces availability only in configured conversations. The gateway independently checks room, session, membership, device signature and origin. A private-only approval additionally requires a verified directory response for the device.

To offer private delivery in all DMs and Dens, remove both room settings and set `ASM_DELIVERY_SCOPE=dm-and-den` at runtime. Mixing scope and room settings disables access. The build flag, directory pin and session requirements still apply. Existing conversations keep their current delivery version. Private and ordinary sends can coexist until every current member approves a permanent switch. Community channels are separate and unchanged. The second rehearsal uses this wider scope and verifies an untouched third DM can still send ordinary messages and receives no private messages from the other rooms.

A pilot room can become permanently private-only. Never repoint or remove its configuration while participants still depend on it. Removing the configuration closes access to the relay, including for approved devices. Historical delivery restrictions persist. Restore the same configuration, relay data and directory keys to resume. The first rehearsal activates a DM and a Den, checks their separate inboxes and verifies that a third chat stays excluded.

### Invitation-only community threads

On a pilot web build, set `ASM_COMMUNITY_DELIVERY=private-threads` alongside the relay, directory and origin settings above. Enable community chat with `COMMUNITY_CHAT_ENABLED=true` and its writes with `COMMUNITY_CHAT_WRITES_ENABLED=true`. The DM and Den scope alone never enables this feature. The ordinary thread starter, replies, moderation, search and notifications remain unchanged. Public channels and public threads have no encrypted composer.

Open **Conversation details** in a private thread and choose **Manage encrypted devices**. The thread creator collects verification codes directly from invited users and gives each verified member the MLS invitation in person. Confirm the roster and device identities before sending. Only the separate private composer sends encrypted content. Moderators need explicit invitations to join it. The service checks the active roster on every request and declines delivery for blocked or banned participants, missing creators and groups beyond the 256-device limit. Locks, archives, timeouts and slow mode prevent private sends. Keep the ordinary composer available for existing clients.

Removing a participant invalidates the previous group. A fresh invitation requires verification again, even if the membership returns to its earlier set. Devices retain previously saved messages. The application cannot recall downloaded copies. Private messages remain outside ordinary community history and moderation tools. Turning the setting off closes access to the private relay for threads.

### Optional witnessed device directory

The directory uses the published AKD 0.13.1 code with its core crate under `crates/directory/vendor/akd_core`. The manifest uses curve25519-dalek 5.1 and ed25519-dalek 3 to address [RUSTSEC-2026-0620](https://rustsec.org/advisories/RUSTSEC-2026-0620.html). Preserve the serial backend on x86-64 and remove the workspace patch when upstream supports the patched dependencies. Run the directory proof and restart tests before changing versions.

This development option covers device lookups for private DMs and Dens. It leaves login, community chats and existing message history unchanged. Keep the existing in-person device and peer verification steps.

1. Build with `cargo build --locked -p asm-relay -p asm-directory`. Use separate persistent storage for each process. Set a restrictive umask and generate distinct credentials with `openssl rand -hex 32` for each of the following files.
2. Give the relay and witness the same `ASM_RELAY_JOURNAL_TOKEN_FILE`. Restart the relay first. It snapshots active devices and records subsequent enrollment, revocation and erasure digests atomically. Keep the relay delivery and erasure tokens away from the witness.
3. Mount `ASM_DIRECTORY_VRF_FILE` only in the witness. Give it a separate P-256 PKCS8 key in `ASM_DIRECTORY_SIGNING_KEY_FILE`, generated with `openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out sign.pem`. Set `ASM_DIRECTORY_DB` to a private absolute path and `ASM_RELAY_PORT` to the relay's loopback port. Back up the witness database and protect the keys separately. Preserve the VRF key across restarts.
4. Give only the witness and web gateway the lookup credential in `ASM_DIRECTORY_TOKEN_FILE` and a distinct loopback port in `ASM_DIRECTORY_PORT`. Start `.cache/cargo/debug/asm-directory`. Keep unrelated credentials out of both processes.
5. Export only the public key with `node -e 'console.log(JSON.stringify(require("node:crypto").createPublicKey(require("node:fs").readFileSync("sign.pem")).export({format:"jwk"})))'`. Pin that JSON independently in `NEXT_PUBLIC_ASM_DIRECTORY_KEY` and `EXPO_PUBLIC_ASM_DIRECTORY_KEY` at build time. Rebuild both clients. Test enrollment, revocation and witness downtime before use. Older builds may ignore the response header.

The witness replays its own checkpoints into an in-memory AKD at startup, checks the relay tail on each request, verifies append-only transitions and verifies the lookup proof. It signs a 60-second response bound to the account digest, roster and command nonce. Missing evidence, an unknown account or an unavailable service blocks pinned lookups. A full page advances the checkpoint and returns unavailable until the next request catches up. A failed durable write requires a restart.

This is a trusted witness model. The initial snapshot cannot establish earlier device history. The witness cannot distinguish an authorized device change from a dishonest relay publishing a new entry. Clients trust the pinned signer. Comparing checkpoints is manual. Protect the witness storage against rollback. Digests and sequence numbers persist after erasure, can be correlated and need a retention review. Removing the journal credential disables reads while recording continues to avoid gaps. For a coordinated rollback remove both client pins and the gateway lookup configuration together, rebuild clients and stop the witness. Keep checkpoints and keys for reactivation.

Run `bun apps/web/scripts/verify-directory.ts` after building both Rust services. Set `ASM_NATIVE_BINARY` to the installed Kotlin interop executable to verify the same evidence on the JVM. With an isolated migrated test database and Redis, run `ASM_TEST_CONTAINERS=1 ASM_TEST_WITNESS=1 bash scripts/testing/security/secure-delivery.sh`, then repeat without `ASM_TEST_WITNESS`.

### Checking directory history independently

For local testing, create a separate empty persistent directory writable only by the witness and set `ASM_DIRECTORY_AUDIT_DIR` to its absolute path. Restart the witness to generate missing AKD proofs from verified checkpoints. It writes `1.json` for the transition from epoch 1 to 2 and one file per subsequent change. An existing conflicting file blocks signing. Preserve conflicting evidence and investigate before restarting. Keep the relay journal, witness database and all keys outside this directory.

1. In **Encrypted devices** on web or **Private messaging devices** on Android, refresh the device list and record **Verified directory checkpoint**. This appears only with a pinned and verified response. Record another checkpoint from a trusted device after a change. Each code contains an epoch number and root hash separated by a colon.
2. Transfer just the proof files between the observed epochs to the auditor. The proofs expose activity volume. Keep them separate from account identifiers, QR codes, snapshots and signed lookup responses. There is no automatic publication.
3. On a separate machine run `asm-directory audit "$PROOF_DIR" "$FIRST_CHECKPOINT" "$LAST_CHECKPOINT"`. The command requires no credentials or network access. It rejects reversed checkpoints, different roots at the same epoch, missing transitions and invalid proofs. For the same epoch, compare codes directly.

Success establishes append-only continuity between those two observations. It cannot establish that a device addition was authorized or rule out other views that neither observer received. Continue verifying participants in person.

### Testing device enrollment

Use the normal local authentication, PostgreSQL and Redis services. Open **Manage encrypted devices** in a DM or Den. The first browser enrolls with its authenticated account. For another browser, transfer its linking code in person to a linked browser on the same account and select **Approve device**. Refresh the new browser within five minutes. Revoking the approver invalidates an outstanding approval. A revoked device cannot re-enroll. Existing local copies cannot be erased remotely.

Inside a DM, select **Open private test** on each account. Exchange the separate verification codes directly with the other person through a trusted channel. Verify both codes before sending. To include linked browsers, select **Manage verified browsers** on each existing browser and enter one verification code per line. Include every other participating browser from both accounts, excluding the browser you are using. Repeat on each new browser. Check the owner and device IDs in person. Account enrollment alone never authorizes a browser for a private thread.

The sender encrypts each DM separately for every verified target and commits all sessions together. Newly linked browsers receive future messages only. After revoking a device, verify the remaining set again before sending. Use **Refresh messages** for new deliveries. Search decrypts local history in batches and pages through 50 matches at a time. It follows the shared search normalization rules. A peer identity mismatch blocks sends. Each browser keeps its own encrypted history and non-exportable signing key in IndexedDB. Clearing site data destroys access to that local copy. There is currently no lost-last-device reset or history recovery for this separate protocol. Keep the original browser available.

Use **Attach a private file** inside a verified DM or Den for one file up to 32 MiB. The browser creates an optional preview for JPEG, PNG and WebP images, encrypts the original and preview separately, then signs 512 KiB chunks. The recipient must be an active conversation member and use the addressed device. The signed delivery manifest contains ciphertext lengths. Only the encrypted message and sealed local history contain the name, keys and digests. Files are unscanned and require an explicit download. Do not open an untrusted file.

The local relay limits each owner to 256 MiB or 4,096 chunks across rooms. Uncommitted chunks expire in an hour. Committed file and preview chunks expire after seven days. Reads check expiry and a cleanup job deletes expired rows every five minutes and on startup. This is logical deletion. SQLite pages, snapshots and downloaded copies may persist. The local transcript keeps the message after file expiry. Re-select the file after an interrupted upload. Retry the existing encrypted message after an interrupted acknowledgment.

In the private browser or Android conversation, select **Manage relay copies** and **Clear delivered copies** to remove this device’s inbound ciphertext through its last saved message. The relay uses the signed device, room and message boundary. Search filters do not affect the boundary. Local history, later deliveries and other devices’ copies stay intact. Attachment permissions remain until the original expiry. Message IDs, sequence numbers, senders and delivery digests remain for ordering and retries. This is logical deletion and does not erase database snapshots or exported files.

Revocation clears the revoked device’s queued messages, pending approvals it granted, unfinished uploads and download permissions. The same cleanup runs at startup for older databases. Committed files remain available to active recipients until expiry. Revocation cannot remotely erase material already saved on the device.

For a development Den, open **Manage encrypted devices** and **Open private test** on every participating browser. One owner browser gathers the complete verification codes in person from every other browser, including additional owner devices. Include at least one browser per current member. The owner checks the user IDs, pastes one code per line, clicks **Verify Den**, then gives the resulting invitation directly to each member. Members verify that invitation in person with the owner. The owner is trusted to associate each code with the right person. Never use the ordinary conversation or relay to exchange these values.

To replace a browser while the people in the Den stay the same, revoke the old browser first. Choose **Change verified Den browsers** and **Prepare new group** on every remaining browser. Repeat the in-person verification with fresh codes. The old invitation cannot reopen the previous group through this setup. The original browser retains earlier text under **Earlier Den history on this browser**. Unsent drafts and files do not transfer. A replacement is local until everyone completes setup, so check the invitation together before resuming.

Single-device rosters retain the original v1 format. Groups with linked devices use a distinct v2 roster. The gateway requires identical ciphertext for every listed device except the sending device. The client verifies the MLS roster and matches the authenticated MLS sender to the delivery metadata. A membership change requires a fresh setup. Choose **Earlier Den history on this browser** to read local text from previous memberships on that device. These pages cannot send or retrieve files from previous groups. This experiment does not migrate ordinary Den history or change community channels.

On the receiving browser, open Settings → Security → Message recovery → Receive an encrypted chat archive. Create a temporary key or use the saved device key. Verify its public recipient on the sending browser. Transfer the encrypted file and choose **View a private text export here**. The viewer accepts at most 64 MiB and 100,000 messages. It keeps the copy in memory and leaves the inbox untouched. Anyone with the public recipient can make a file, so treat sender labels as unverified.

After opening a linked device, choose **Read saved text** to page through earlier private messages. This reads the local copy without contacting the relay, downloading files or retrying pending sends. On the web, if a previously verified peer changes, the local reader still supports search and encrypted export. Closing the reader leaves verification pending. In **Earlier Den history on this browser**, select a membership before exporting. The file covers only the selected group, including when the group changed without a membership version change.

Use **Export my local history** inside a verified private DM or Den to stream all locally saved text, newest first, to an age recipient you control. The decrypted JSON Lines file includes the sender, message ID, sequence and text. It excludes attachment bytes, decryption keys, device and session secrets. Search filters do not limit export scope. Browsers without a file picker buffer up to 64 MiB of ciphertext. The file is a read-only archive and cannot restore a ratchet.

Run `CHROME_PATH="$(command -v google-chrome)" timeout 120 node apps/web/scripts/verify-core-crypto.mjs` at the repository root with the locked dependencies installed. The test intercepts requests for a synthetic origin, supplies the packaged CoreCrypto worker and WebAssembly, and exchanges real encrypted payloads in memory. It covers persistent identity, replay and tamper rejection after reload, out-of-order direct messages, wrong-room and wrong-peer rejection, MLS admission, removal, and file and preview decryption. The default invocation does not exercise production bundling or a native app.

- Direct sessions use Wire Proteus. Peers must obtain the expected device fingerprint independently. These sessions do not implement Signal wire compatibility.
- MLS uses basic credentials. A device ID or user UUID alone proves no account ownership. The fixture passes trusted fingerprints of the exact key packages and welcome bytes. Receiving those fingerprints alongside the bytes from the same untrusted service would defeat the check. The optional witness covers device lists only. Its offline proofs cover append-only directory history. Relay revocation alone does not remove a member from an MLS epoch.
- Encrypted device storage is independent of login and the legacy identity. Losing local state loses this device. A non-exportable key can still be used by malicious JavaScript executing on the same origin. A Web Lock excludes concurrent writers until the owning document is closed. The second tab fails closed. Browser reload and competing tabs are covered.
- The file and thumbnail use distinct age identities. The protected message carries their secret material and ciphertext digests. Keep that descriptor away from logs, indexing, upload metadata and push. The test bounds files at 32 MiB and thumbnails at 1 MiB. It does not change the existing scanned upload path.

Run the local relay checks from the repository root.

```sh
cargo test --locked -p asm-relay
cargo build --locked -p asm-relay
bash scripts/testing/security/secure-browser.sh
```

Run `bash scripts/testing/security/secure-android-bindings.sh` with Gradle 9.4.1 to compile the same Kotlin sources against the pinned Android AAR. This checks the binding API and the presence of arm64-v8a and x86_64 libraries. Device execution and app integration require separate testing.

For Linux x86-64 interoperability use JDK 21 and Gradle 9.4.1. Run `gradle -p services/security/interop installDist` and add `ASM_NATIVE_BINARY=services/security/interop/build/install/asm-interop/bin/asm-interop` to the browser command. The fixture pins CoreCrypto 12.0.0 on both ends, opens disposable native storage, initiates Proteus sessions in each direction and joins a browser-created MLS group. Both clients check the MLS roster, reject a mismatched sender without consuming the message, accept the correct sender and reject replay. It exchanges fingerprints through the fixture process. It does not emulate Android Keystore, iOS Keychain or device verification.

The suite builds a minimal Next.js export importing the actual dialog and opens it in Chromium. Separate profiles exercise browser linking, simultaneous Proteus initiation, private sends, file delivery, reload, search and read-only history transfer. Three Den members on four browsers exchange MLS messages and reopen earlier text after a membership change. The fixture creates a private temporary directory, random service credential and ephemeral loopback listener. It relays real Proteus prekeys and ciphertext, MLS application data and an MLS removal commit. The test driver plays the trusted gateway. Run `bash scripts/testing/security/secure-delivery.sh` separately under the disposable integration environment with migrated PostgreSQL, Redis and `ASM_TEST_CONTAINERS=1` to exercise the Next route with real membership rows and a mocked session. The route requires the port and token and returns 404 in production.

The Next gateway verifies the session, origin, conversation membership and short-lived ES256 signed command. It forwards the verified device ID, public key thumbprint and nonce over authenticated loopback. The Rust service trusts that gateway. SQLite records sender, recipient, device, ordering and request metadata alongside opaque packets. A signing key and Proteus fingerprint cannot be reused across accounts. An active device must approve each additional device. Hex encoding is a transport constraint and cannot prove that a sender encrypted a payload.

Proteus and MLS both checkpoint ciphertext and a sealed local copy in the same transaction that advances the session. A lost acknowledgment retries the identical batch and request ID. A stale head or an inactive recipient returns HTTP 412 after the idempotency lookup, releases the rejected batch and requires refreshing before retrying. A transient failure leaves the batch pending. Pending work is isolated by conversation, including separate groups for each Den membership. The device retains the original single-entry format when only one conversation is pending. At 128 pending rooms or 8 MiB of checkpoints, additional writes can fail until the backlog decreases. Neither proxy nor client forwards failures to the legacy composer.

Before enabling a production protocol, verify peer changes, authenticated roster transitions, rejoin boundaries, encrypted attachment authorization, bounded retention, secure recovery, mixed native and web clients, and rollback. Preserve old ciphertext, wraps and login credentials. Unsupported clients must decline new secure sends. Keep committed secure messages and client state intact on rollback.

### Android development and pilot clients

From the repository root run `rustup target add aarch64-linux-android x86_64-linux-android` and `bash scripts/testing/security/build-android-files.sh` with NDK 27.1.12297006 under ANDROID_HOME or an explicit ANDROID_NDK_HOME. Repeat the build after cleaning Android outputs or changing the Rust library. Set `ASM_ANDROID_SECURE_DELIVERY=1` during both Expo prebuild and Gradle assembly to include the CoreCrypto client and use Android API 26 or higher. Regenerate native projects when changing that flag. Default builds autolink a disabled module without the native dependency. The development setting requires a debuggable application and a loopback endpoint. Expo Go and iOS have no native module. No existing message key, conversation or login is converted.

For an Android pilot set `ASM_ANDROID_SECURE_DELIVERY=pilot` for prebuild, Expo export and Gradle. Use the same API 26 minimum and Rust libraries. Set `EXPO_PUBLIC_API_URL` to the exact HTTPS origin in the server’s `APP_URL`, with no trailing slash, and `EXPO_PUBLIC_ASM_DIRECTORY_KEY` to the same public JWK used in the web build. Both values are embedded in the bundle. The web and Android build configurations reject private keys and require the public JWK to contain only `kty`, `crv`, `x` and `y`. Rebuild for changes. The module runs only in a 64-bit process. A JavaScript update cannot enable the native pilot on a standard build. The device panel requires a fresh lifecycle response for a configured pilot conversation. Requests use Expo fetch with redirects disabled. The Android Keystore and directory verifier still perform the signing and proof checks.

The module uses a separate per-account SecureStore entry and a device UUID in app-private storage excluded from Android backups. Opening an enrolled device checks the original fingerprint and requires the existing database. The JVM test uses the same store and direct session code across close and reopen. Test actual device storage, app restarts and loss of the Keystore before rollout.

In an enabled Android development client connected to a local web and auth stack, open conversation details and select **Set up this Android device**. Device commands use a per-device Android Keystore signing key. If another device is enrolled, compare the linking code on both screens in person, approve it from the first device, and refresh within five minutes. The Android device panel supports enrollment, approval, directory checks and revocation. Enrollment alone does not switch either chat composer to private delivery.

Android shows the device linking code and the separate DM verification code as both QR images and selectable text. Each QR image encodes exactly the text alongside it. Use a trusted offline reader or copy the full text in person. Keep the two steps separate. Approving a device allows it to join an account. Verifying a DM selects the receiving devices for that conversation.

If a device changes or an unknown sender appears, pause the exchange. Meet in person to compare the current device lists. Revoke unexpected devices on your own account, then verify the remaining codes on both sides. For a Den, check the membership with its owner before accepting a replacement invitation. Keep the local app data while investigating so you can still read and export saved history.

For a private DM, exchange the separate conversation verification codes in person, enter one per receiving device and confirm on both sides. Refresh to read the next page or retry pending delivery. The panel initially shows the latest 50 messages. Use **Read saved text** and **Read older messages** for earlier pages. Refresh private messages to resume sending. Search this device scans saved text in this conversation and pages through older matches locally. The Android mailbox has an 8 MiB limit across rooms and stops accepting writes at capacity. Keep the original device until you have saved any history you need. Use **Attach a private file** for a document up to 32 MiB. Supported images get an independently encrypted preview. The Rust age library verifies and opens files on the device. **Save** creates a decrypted copy in the selected folder. Encrypted transfers use a temporary ciphertext cache. Files received by earlier Android builds that retained only an attachment flag still require the original browser. The ordinary chat composer remains unchanged.

Use **Transfer encrypted text history** in private DMs and Dens. On the receiving device, select **Show public recipient** and share that public age recipient directly. On the sending device, refresh the conversation, paste and verify the full recipient, then choose **Save encrypted text archive** and a folder. Transfer the resulting file and choose **Open encrypted archive** on the receiving device. The reader accepts up to 8 MiB of decrypted text and displays 50 entries per page, newest first. Treat sender names and text as unverified because anyone with the public recipient can create an archive. Keep the receiving device and its app data. The archive covers one locally saved conversation at a time. Select an earlier Den group before export to transfer just that group. Close earlier messages to return to the current group. Archives exclude attachments and session keys. Opening a file cannot restore a lost device or resume a session.

For a Den, prepare a device code on each participating member device. Share them directly with the owner. The owner verifies one code per line, then distributes the resulting invitation in person. Check the full invitation against the owner’s copy before accepting. Each participant must be represented. Multiple devices per member use the v2 roster. After membership or device changes, use fresh codes and a fresh invitation. Select an earlier group to read its last 50 saved messages without contacting the relay. Use only a 64-bit Android development client for this feature.

To test the Android runtime, select a disposable emulator by serial with ADB. Run `bash scripts/testing/security/secure-android-device.sh emulator-5554` with Gradle 9.4.1, JDK 21 and Android SDK 37. This builds and installs a separate instrumentation APK, checks signing and missing keys, exchanges synthetic messages through two encrypted device stores and checks replay and pending delivery across reopens. It replaces a Den group, transfers the earlier group’s text and verifies that the new group remains unchanged. It also checks archive paging, wrong recipients, truncation and attachment metadata exclusion before uninstalling the test package. It does not install the Expo app or access an account.

### Account deletion receipts

The web confirmation form offers a read-only receipt before submission. Save it privately. An unused code has no status. After acceptance, the browser passes the receipt once through tab storage to `/deletion-status`. A signed-out browser can also submit it manually. Anyone holding a code can see the request times and cleanup state. Never include it in a support ticket or URL.

On mobile, save the selectable receipt and website address before confirming. Open Help → Check account deletion status in the app or use the website. The native route discards URL parameters and only accepts a manually entered code. When the accepted response matches the reviewed account and code, the mobile client attempts to remove that account’s legacy message key and private device secret before signing out. The updated Android development client also verifies the database fingerprint before removing the private database and signing key. Ordinary sign-out keeps device keys. Prior builds, interrupted cleanup and devices without the optional native module can leave encrypted files or verification records behind.

Deploy the updated purge worker before enabling the new receipt UI. Workers that predate receipt tracking remove the request without writing confirmation. A missing or expired record never counts as proof of deletion. The current worker commits a completion marker with account removal after queued media cleanup and any configured relay purge. The marker contains only a namespaced digest and a 30-day expiry and uses the existing reservation sweep. A completed account purge does not attest to backup expiry, deletion of downloaded files or erasure from other devices.

Run `bash scripts/testing/security/secure-delivery.sh` in the isolated integration environment to check lost responses, expired proofs, cleanup retries and receipt expiry. To test the browser, use a dedicated disposable database with no other worker running. Start a production build on loopback with `APP_URL=http://127.0.0.1:<port>`. With the same app URL and database, set `ASM_TEST_CONTAINERS=1`, `ASM_DELETION_BROWSER=1` and `CHROME_PATH` to the Chromium executable. Run `bun test --env-file=.env.test --timeout=60000 apps/web/src/app/deletion-status/deletion-status.integration.test.ts`. This test runs the real deletion sweep.

## Linode delivery deployment

Main CI publishes the relay and directory together when their sources, shared credentials, Rust toolchain, lockfile or delivery image change. Both applications live on Beta. Use the existing Linode API secrets and the dedicated Actions secrets `DOKPLOY_BETA_RELAY_APP_ID` and `DOKPLOY_BETA_DIRECTORY_APP_ID`. The deploy script checks both targets before updating either, pins each digest, and waits for a new successful relay deployment before starting the directory deployment. Run it with `--check` to validate the targets without changing them.

Keep each service on one replica with stop-first updates, a separate persistent volume at `/data`, and no domains or published ports. The relay owns `asm-private-relay-ipc-v1` at `/run/asm-relay`. The directory mounts this volume and owns `asm-private-directory-ipc-v1` at `/run/asm-directory`. Use `ASM_PRIVATE_TRANSPORT=unix` on both services and the co-located web gateway. Only the two socket volumes and the delivery and lookup credential files belong on web. The socket group is 1001. Protect the database volumes, signing key, VRF material and journal credential separately. Never move either service to an ephemeral host.

Set the Actions variable `NEXT_PUBLIC_ASM_DIRECTORY_KEY` to the canonical public JWK for the deployed signer before building a pilot web release. CI validates and encodes the public key. The Docker build enables the pilot only when the key is present. Validate the mounted sockets, host origin and erasure path on every deletion worker before offering rooms. Alpha cannot reach the Beta sockets over loopback. Preserve the delivery state and credentials across rollback and restore tests.

### Account erasure from Alpha to Beta

The earlier loopback instructions apply only to a co-located relay. For Linode, mount the same random erasure secret on the relay and each Alpha deletion worker as `ASM_RELAY_ERASURE_TOKEN_FILE`. Keep it off web and the directory. Use `ASM_PRIVATE_TRANSPORT=unix` on the relay and web. On Alpha set `ASM_RELAY_ERASURE_GATEWAY=beta`, leave `ASM_RELAY_PORT` and inline erasure credentials unset, and mount a separate random gateway credential as `ASM_ERASURE_GATEWAY_TOKEN_FILE`. Use independent 32-byte random values encoded as lowercase hex.

Web needs only the lowercase hex SHA-256 digest of the gateway credential as `ASM_ERASURE_GATEWAY_SHA256` for this route. Hash the text without its final newline. Remove the obsolete `ASM_ERASURE_TOKEN_SHA256` setting. Keep clocks synchronized. Allow Alpha to POST over HTTPS to `https://asocialmedia.cc/api/internal/relay/erase` without redirects. Exclude authorization headers and bodies from logs.

Deploy the relay and web before enabling the Alpha worker. Web checks gateway access and the deletion deadline. The relay checks a worker proof bound to the actor, timestamp and nonce within 30 seconds. Alpha verifies a matching receipt before finalizing. Retries are idempotent. Verify a disposable deletion, an early request and a failed receipt before enabling private delivery. If verification fails, keep deletion requests pending and restore connectivity or matching credentials. Do not unset the worker configuration to skip cleanup.

For a rolling credential change, install the new credentials on the receivers first. Set the old digest on web in `ASM_ERASURE_GATEWAY_SHA256_PREVIOUS` with `ASM_ERASURE_GATEWAY_SHA256_PREVIOUS_UNTIL`. On the relay mount `ASM_RELAY_ERASURE_TOKEN_PREVIOUS_FILE` and set `ASM_RELAY_ERASURE_TOKEN_PREVIOUS_UNTIL`. Both deadlines are Unix seconds and must be within 24 hours. Restart the receivers, switch the Alpha workers, verify signed receipts and remove the previous settings. The gateway secret and relay signing key must remain distinct.

If web fails over to a host without the Beta socket volumes, erasures stay pending. Restore routing to the healthy gateway and verify retries before confirming deletion. For a partial rollout, stop further updates, compare both image digests with the last successful release and restore a compatible pair with the same persistent volumes and signing keys. Check a witnessed enrollment and a disposable erasure before resuming. Never revert the database delivery version.

## Historical secret findings

The full-history Gitleaks scan uses 40-character commit IDs. Each entry in `.gitleaksignore` applies only to a specific historical commit, file, rule and line. These nine entries cover one public Android origin, one storage object path, two idempotency fixtures, two examples of the same documentation credential, the old FCM test signing fixture and two copies of the retired development VAPID key. A new commit that introduces the same material should fail scanning. Treat previously committed credentials as public.

For local web push, run `bun scripts/local-setup/generate-vapid-keys.ts` once per checkout. The script creates a fresh pair in the auth and web development overrides without printing the keys. It refuses to replace an existing pair. Re-enable local push subscriptions after replacing the development key. Production uses separate credentials.
