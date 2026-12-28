# ASM protocols service

Elysia on Bun, in the existing Bun workspace. This service handles public Bluesky and Mastodon reads and an optional Jetstream consumer. The [shared adapter contract](../../packages/protocols/README.md) lives in `@asm/protocols` and has no dependency on Elysia, Next.js, React or the database.

Web and mobile Home feeds combine ASM, Bluesky and Mastodon. Readers can filter by network or open a pinned Bluesky generator from the feed menu. [Mastodon discovery](../../docs/architecture/mastodon.md) combines background inventory with live instance, hashtag and profile lookups. Durable external references, ASM comments, bookmarks, amplifications, and authored responses are implemented. Web cards, media, loading states, and Eddies reuse ASM components. Author links on web and mobile open ASM-hosted profiles with public Posts, Replies, and Media tabs. The existing Web gateway owns linked-account writes. Starting the read service does not import Bluesky history or create external ASM accounts.

Web discovery uses browser language and timezone-derived country as coarse relevance hints, with explicit device-language, English, and all-language choices. Locale is part of discovery cache and cursor identity. Declared languages and longer untagged text are filtered before recommendation-visibility reads; regional affinity boosts eligible candidates without guaranteeing nearby content. Cached Home pages survive detail/profile navigation, while new candidates wait behind the existing new-content badge until the badge is clicked or the reader scrolls back to the top. Web and native share one feed SSE connection per viewer and locale. ASM writes publish change hints after commit. After storing policy-checked Jetstream arrivals, workers publish their IDs to the internal Redis channel `asm:protocols:inventory:changes:v1`. The coordinator batches these IDs, reads the surviving rows and checks them against active discovery watches. Only locale and mode hints reach subscribers. Public generators can change outside Jetstream, so shared server reconciliation also compares head fingerprints. Web and mobile coalesce hints and read the authorized feed head without polling or moving the reader. Named heartbeats detect stalled connections. Reconnection reconciles missed changes, and backgrounding releases the stream. Deploy the coordinator before switching the workers to the new channel.

## Packages

- Elysia: validated internal HTTP routes and health/readiness endpoints.
- `@atproto/lex` and `@bsky/sdk`: official public XRPC client, generated Bluesky schemas, and response validation.
- `@atproto/syntax`: AT identifiers, DIDs, NSIDs, and canonical record URI parsing.
- `@bsky/jetstream`: official v2 wire decoding and live transport, with explicit resource bounds and worker-owned reconnect/checkpoint policy.
- `@asm/logger`: Pino locally and OTLP export to OpenObserve, reusing the project's existing configuration.
- ioredis: ownership lease, checkpoint fencing, and ephemeral invalidation notifications. No source post bodies are written to Redis by the worker.

`@atproto/common-web` is a utility package, not an additional synchronization service. Add a direct dependency only when consuming one of its utilities. `@atproto/tap` connects to a separate Tap service for selective verified repo synchronization and backfill. It is not needed for the public AppView/Jetstream read path; reconsider it when implementing retained-reference reconciliation or native AT Protocol synchronization.

## Run locally

Install dependencies from the repository root with `bun install`. There is one root `bun.lock`; do not initialize this folder as a standalone project.

`bun run dev` at the root starts this service through Turbo alongside web, auth, and media processing. `apps/protocols/.env.defaults` supplies local defaults: loopback port 3012, readable Pino logs, an internal development credential, Redis, service-specific OpenObserve streams, and a Jetstream subscription restricted to the single `bsky.app` DID. No Bluesky API key is needed.

The service prints its version, URL, health URL, readiness URL, read status, and tracked-account count. `readsEnabled: false` means the internal credential is missing; it does not mean that the process failed to start. A stream can briefly report not ready while it acquires its Redis lease and connects.

Environment priority is injected variables, `apps/protocols/.env.local`, `apps/protocols/.env`, the root `.env`, then development defaults. The scripts disable Bun's implicit environment loading so this order stays consistent when launched from the root or the workspace. When `NODE_ENV` is absent, source execution defaults to development, matching the other local services. Production containers explicitly set `NODE_ENV=production`, never load `.env.defaults`, and reject the committed development credential.

Use `.env.local` for private local overrides. Root secrets and explicit values take precedence over development defaults. OpenObserve's local credentials match the existing development infrastructure; production credentials must be provided separately. The internal credential stays on the server and must never be added to `NEXT_PUBLIC_*` or `EXPO_PUBLIC_*` variables.

For deployment, use `.env.example` as the configuration reference and supply a generated production token. The minimal read-only settings are:

```text
PROTOCOLS_HOST=127.0.0.1
PROTOCOLS_PORT=3012
PROTOCOLS_INTERNAL_TOKEN=replace_with_a_random_url_safe_token_of_at_least_32_characters
PROTOCOLS_JETSTREAM_ENABLED=false
REDIS_URL=redis://your_internal_redis:6379/0
OTEL_SERVICE_NAME=asm-protocols
OPENOBSERVE_LOG_STREAM=asm_protocols_logs
OPENOBSERVE_METRIC_STREAM=asm_protocols_metrics
OPENOBSERVE_TRACE_STREAM=asm_protocols_traces
```

Generate a credential with `bun -e 'console.log(crypto.randomUUID() + crypto.randomUUID())'`. Do not commit the generated credential. The example placeholder is not a deployment credential.

From the root:

```sh
bun run --filter @asm/protocols-app dev
```

The environment loader uses the workspace location rather than the shell's current directory. Keep service-specific telemetry names explicit when the root environment contains another application's names.

For JSON stdout use `NODE_ENV=production`; development uses the existing Pino pretty output. Use the existing `OPENOBSERVE_ENDPOINT` or `OTEL_EXPORTER_OTLP_ENDPOINT` and credentials. Endpoint overrides and stream names follow `@asm/logger`. Tests verify exports against a local HTTP collector, not a production OpenObserve account.

## HTTP boundary

- `GET /health`: public liveness, independent of upstream availability.
- `GET /ready`: HTTP read readiness; returns 503 while draining or while configured Redis is recovering. Stream connection and leadership are reported separately, so a standby replica can serve reads.
- `GET /v1/capabilities`: supported sources, tabs, and write capabilities.
- `GET /v1/bluesky/discover?mode=latest`: public discovery with opaque continuation cursors. The default source is Bluesky's public What's Hot generator, which supplies posts from many authors instead of a fixed publisher list. Each refresh reads at most 30 candidates; selection favors distinct authors before filling remaining slots from repeat authors. Latest sorts the selected candidate window by date; ranked modes retain generator order among equally represented authors. `personalized` accepts ASM interest topics for candidate search and ranking; the web gateway derives them from the signed-in ASM recommendation profile and applies viewer exclusions. Logged-out readers share the locale-aware discovery fallback; Trending remains a popularity ranking rather than a Bluesky account timeline. Generator candidates respect recommendation opt-outs in every mode, with at most three concurrent policy reads. Unconsumed posts stay in temporary continuations, and canonical URIs deduplicate subsequent pages.
- `GET /v1/bluesky/profile?actor=bsky.app`: public profile represented as an external identity.
- `GET /v1/bluesky/author-feed?actor=bsky.app&tab=media&limit=20`: posts, replies, or media, with opaque cursor pagination.
- `GET /v1/bluesky/feed?feed=at%3A%2F%2F...` reads a selected public feed generator.
- `GET /v1/bluesky/starter-pack?uri=at%3A%2F%2F...` resolves a Starter Pack and its list through AppView. The worker allowlist includes `app.bsky.graph.getStarterPack` and `app.bsky.graph.getList`.
- `GET /v1/bluesky/post?uri=at%3A%2F%2F...`: one public post; missing results are not proof of deletion.

All `/v1` routes require `Authorization: Bearer <PROTOCOLS_INTERNAL_TOKEN>`. With no configured token they return 503. Keep this credential on the backend. This is not ASM user authentication, a browser-facing API, or a substitute for per-user permissions. Do not expose the service directly to public traffic. Web/mobile integration must preserve ASM authorization and source visibility rules.

Routes return `Cache-Control: no-store`. Temporary upstream caching happens in the service, not in a shared HTTP cache containing internal credentials. Request IDs are validated or generated. Logs contain operation names, duration, status categories, and trace correlation rather than bearer credentials, query strings, or source content.

## Current limits and visibility

The in-process upstream cache has a 16 MiB UTF-8 payload/key budget and at most 256 entries; object/runtime overhead is additional. Profiles expire after 60 seconds, feed heads after 10 seconds, continuation feed pages after 30 seconds, and batched post reads after 10 seconds. The service permits at most sixteen concurrent upstream reads (the reusable adapter defaults to four), a five-second timeout per attempt, and a two-MiB response cap. The adapter retries transient read failures once with jitter; SDK retries are disabled. Invalid data, access restrictions, and 429s are not retried. A 429 starts a cooldown of at most five minutes within that reader. Five failed reads open a 30-second circuit; one probe tests recovery before normal reads resume. Shutdown cancels in-flight reads and retry waits.

Production discovery requires Redis even with Jetstream disabled. Discovery pages and continuations are shared across replicas in a temporary cache bounded to 32 MiB of keys/payloads and 512 entries. Redis object overhead is additional. Atomic refresh leases prevent replicas from refreshing the same page together and reject stale writes. A process coalesces identical requests and admits at most 32 distinct discovery requests, with a 12-second deadline. At most two cache misses build pages concurrently; each uses up to six rolling recommendation-policy workers. Independent feeds no longer wait behind a single discovery queue. Overload returns a retry hint instead of growing an unbounded queue. Active heads remain readable while a fenced background refresh builds their replacement. Head cache entries last sixty seconds, and reconciliation emits only after the replacement is stored. Continuation cache entries last thirty seconds, and their snapshots remain independent of head refreshes. Empty or duplicate continuation windows advance up to three cursors per load-more operation. Upstream adapter caches and circuits remain per process; use one replica initially and measure upstream traffic before increasing the replica count.

The web gateway caps concurrent protocol requests at 64 per process and applies shared Redis budgets before reads or feedback writes. Production ingress budgets use the trusted proxy identity; configure that proxy correctly. Feedback additionally has an account budget. Bodies have a two-KiB limit and deadline, cross-origin browser writes are rejected, and service redirects are disabled. Dependency failures produce safe errors with request IDs and retry hints; clients retain rendered content and retry transient failures with bounded backoff.

### Label visibility

Guest reads and new accounts hide advisory labels. Signed-in readers use **Settings → Network → Moderation** for Hide, Warn or Show choices on misleading information, abuse and other advisories. Up to eight labeler DIDs can override category defaults. The choices apply to labels AppView supplies and leave remote subscriptions unchanged. Negated and expired labels are ignored. The strictest applicable decision across post, author, self-labels and quotes wins. AI declarations remain informational. Access restrictions, spam, scams and the adult-media gate remain independent.

Only Web derives the internal `advisory=1` and `explicit=1` flags from saved preferences. The four combinations have separate reader caches, search keys and discovery continuations. Opted-in advisory discovery reads generators directly through the coordinator, bypassing conservative prepared snapshots. During inventory-only fallback the coordinator can return conservative candidates. Web applies account preferences after shared reads. A warning conceals the card until the reader reveals it. Compact search uses placeholders, and flattened replies and automatic video feeds omit warned content.

Ranked discovery reads `app.bsky.actor.contentVisibilityDeclaration` and excludes authors who opt out of recommendations. An outage or invalid declaration fails closed for that source.

### Pinned feeds and Starter Packs

Open **Feed tuning → Feeds and Starter Packs** on either client. Paste an AT URI or a full bsky.app feed or Starter Pack link. Ten public generator pins sync in the existing revisioned network preferences. Generator pages preserve source order, paginate with opaque cursors and pass through Web's media, block, moderation, feedback and promotion checks. Generators requiring a Bluesky session cannot be read through public AppView.

The signed-in `/api/protocols/bluesky/collections` gateway accepts `feed` or `pack` on GET. A pack preview resolves the actual list, checks owner and record identity and returns up to 150 distinct eligible members. **Follow in ASM** submits selected DIDs in batches of ten. Web rechecks membership and account status, then uses the existing local follow transaction. Existing follows and blocked accounts are skipped. The 100-account cap includes all external sources. A partial import can be retried without duplicating follows. Batches send Following change hints and invalidate suggestions. No Bluesky follow is written. See [external sources](../../docs/architecture/external-sources.md) for rollout and verification.

Browsing creates no database records and downloads no media into RustFS. The first authenticated bookmark, amplification, or comment creates one canonical external reference and a validated snapshot, capped at 64 KiB. Separate engagement and comment tables keep remote identities out of ASM accounts, native posts, and Aura. Unique keys deduplicate concurrent first interactions and retried comments. Saved lists and discussions resolve their source posts again through the AppView. Confirmed absence clears the retained snapshot while preserving ASM discussion. Upstream failures return a retryable error, preserving an already displayed post instead of replacing it with a successful unavailable result. Stream invalidation clears temporary adapter reads, with bounded TTLs on other replicas.

## Enable Jetstream

Set `PROTOCOLS_JETSTREAM_ENABLED=true`, `REDIS_URL`, `PROTOCOLS_ASM_URL` (the web service origin), and the same `PROTOCOLS_INTERNAL_TOKEN` used by web. `NEXT_PUBLIC_URL` is a fallback for the web origin; development defaults to `http://localhost:3000`. The protocol service reads the authenticated ASM follow registry every thirty seconds and reconnects only changed subscriptions. Database follows survive service/Redis restarts. `PROTOCOLS_BLUESKY_DIDS` is now an optional comma-separated seed list, never a user follow database. Do not rewrite environment files for follows. With no seeds or stored follows, the worker opens no socket. Each subscription contains at most 1,000 DIDs; at most 16,000 followed authors and 1,000 seeds are admitted. Empty filters can never turn into a network-wide stream.

ASM users can follow up to 100 public Bluesky accounts without connecting Bluesky. Web exposes Follow in ASM on external profiles and a management list beside the connection settings. Native exposes the action in each Bluesky post menu and management through the Bluesky library. Local follows populate the mixed Following feed and supply priority candidates to discovery; algorithmic candidates still honor recommendation opt-outs. Linking/unlinking Bluesky does not change this graph and no remote Bluesky follow is written. See [external sources](../../docs/architecture/external-sources.md) for local and linked actions.

The default endpoint is `wss://jetstream.us-east.bsky.network`; the west v2 endpoint is also allowed. The worker subscribes to posts, profiles, content visibility declarations, thread gates, and post gates, retaining identity/account/sync events. Each incoming event is handled in order, the read cache is invalidated, and a Redis Lua script checks current ownership before advancing its cursor and publishing minimal invalidation metadata.

The transport has a one-MiB unread byte cap and a 256-KiB individual-message cap. It uses the official SDK's live-only flow and does not request metered archive replay. The worker owns retry backoff, deduplicates already committed sequences, and scopes checkpoints by endpoint and filter set. A changed endpoint or account/filter selection deliberately has a different checkpoint.

A Redis lease prevents duplicate active subscriptions for the same scope. A standby instance remains available for reads and reports its stream state separately. Lease loss aborts the socket; stale owners cannot advance checkpoints or release another owner's lease. Redis commands fail promptly while disconnected rather than accumulating offline; reconnection continues automatically and readiness recovers without a restart. Worker retries back off with jitter and resume from committed progress.

An outdated-cursor advisory pauses/reconnects without silently skipping to the tip. If it persists, operational reconciliation is needed; automatic historical recovery is not implemented. Do not describe this milestone as guaranteed gap-free synchronization. Source deletions invalidate temporary reads. Saved lists and discussions also revalidate retained records when read; this is read-time reconciliation, not guaranteed historical synchronization.

SIGINT/SIGTERM stop the stream, release ownership, stop Elysia, disconnect Redis, and shut down the OpenTelemetry providers. Use one replica initially. Multiple differently filtered instances can overlap authors; no cross-scope deduplication guarantee is implemented.

## Tests and checks

From the repository root:

```sh
bun run --cwd packages/protocols test
bun run --cwd apps/protocols test
bun run check
bun run check-types
```

The suite exercises official SDK response validation, safe normalization, UTF-8 facets, visibility restrictions, cache capacity and TTLs, concurrent request coalescing, timeouts, upstream cooldown, Elysia authentication/validation/errors, a real loopback WebSocket, replay/checkpoint behavior, standby ownership, cancellation, and Pino/OTLP correlation with a local collector.

The app test command runs through the root test runner, which provisions disposable services for integration tests. Pass `--integration` to run only the app's integration tests. Lease fencing, discovery storage, and the worker roster ACL tests use the provisioned Redis endpoints. Recovery tests cover bounded retries, circuit opening and a single recovery probe, cancellation of stalled transports, lease-renewal loss, a thousand coalesced discovery readers, cross-replica continuation reuse, and Redis byte/entry limits and expiration.

## Latest local validation

Validated on 2026-10-16:

- Hardening validation: the repository suite passed with 6,692 tests and four skips; the expanded focused protocol/feed/feedback suite passed all 71 tests, including both real Redis tests. Root formatting/lint and type checks passed. A separate service process started with Redis unreachable, became ready automatically when Redis returned, stayed live through a second outage, recovered readiness again without restarting, and shut down cleanly. The thousand-reader test verifies request coalescing with controlled upstream fixtures; production capacity and sustained traffic still require deployment measurements.
- The full repository suite passed: 6,680 passed, five skipped, and zero failed. This includes discovery continuations, recommendation opt-outs, feedback/Undo, native thread grouping, real Redis lease fencing, environment precedence, and Pino/OTLP correlation.
- Root `bun run check` and `bun run check-types` passed. Live Redis validation confirmed feedback persistence, expiry, author mute, and Undo; browser checks confirmed live cards, the source dropdown, post dismissal, and author mute/Undo on desktop and a 390-pixel viewport.
- A signed x86_64 release APK built, installed successfully, and matched the changed source modules. Because release API resolution rejects cleartext localhost overrides, the actual local Home feed was checked in an isolated Expo development app on `emulator-5554`: live posts, source switching, post dismissal, author mute, both Undo paths, and native error logs passed. The installed main app and its account data were retained. Production API deployment remains unverified.
- Live HTTP smoke returned 200 for health, readiness, capabilities, the Bluesky public profile, and a media author feed containing two posts.
- The running development service on port 3012 returned readiness with `stream: connected`; public profile/media reads succeeded, and the matching request log was found in the real local OpenObserve logs stream. This does not validate replay after a production outage.
- A clean frozen-lockfile production-only install started, rejected unauthenticated reads, served a live profile, and stopped cleanly without leaking its credential. The container image has not been built locally: the installed Docker-compatible runtime fails before building with a user-namespace/pause-process error. Production deployment and production OpenObserve delivery remain unverified.

## Optional remote public-read workers

The coordinator can use spare VPS capacity while retaining ranking, content policy, discovery cursors, and Jetstream ownership. It distributes cache-miss public Bluesky reads across its local egress and optional remote workers. Responses still pass through the coordinator's existing Lexicon validation, normalization, safety checks and shared caches. Workers do not handle OAuth, authenticated writes, or ASM sessions. Public-read mode needs no database connection; optional background ingestion uses the coordinator's Redis and still needs no Postgres.

Deploy the same protocols image on the remote VPS with these runtime variables:

```dotenv
NODE_ENV=production
PROTOCOLS_MODE=read-worker
PROTOCOLS_WORKER_ID=us-east
PROTOCOLS_WORKER_TOKEN=replace_with_a_dedicated_random_token_at_least_32_characters
PROTOCOLS_WORKER_CONCURRENCY=8
PROTOCOLS_HOST=0.0.0.0
PROTOCOLS_PORT=3012
OTEL_SERVICE_NAME=asm-protocols-us-east
OTEL_EXPORTER_OTLP_ENDPOINT=https://your-openobserve.example/api/default
OPENOBSERVE_USER=your_ingestion_user
OPENOBSERVE_PASSWORD=your_ingestion_password
OPENOBSERVE_ORG=default
OPENOBSERVE_LOG_STREAM=asm_protocols_us_east_logs
OPENOBSERVE_METRIC_STREAM=asm_protocols_us_east_metrics
OPENOBSERVE_TRACE_STREAM=asm_protocols_us_east_traces
```

Use a dedicated worker credential, not the coordinator's internal token. Omit `PROTOCOLS_INTERNAL_TOKEN`, `PROTOCOLS_ASM_URL`, and `PROTOCOLS_READ_WORKERS`; leave Jetstream disabled. Omit `REDIS_URL` for public reads alone. Route the worker's HTTPS domain to port 3012. `/health` is minimal public liveness; `/ready` and `/v1/worker/read` require its bearer credential. Only allowlisted public read operations on fixed Bluesky hosts are accepted. Redirects and caller headers are never forwarded upstream. Workers bound concurrency, duration and response bytes, and share upstream-host cooldowns across HTTP reads and background hydration.

On the existing coordinator add a secret runtime JSON array:

```dotenv
PROTOCOLS_READ_WORKERS='[{"id":"us-east","url":"https://protoalt.asocialmedia.cc","token":"same_dedicated_worker_token"}]'
PROTOCOLS_WORKER_TIMEOUT_MS=1800
```

An absent variable or `[]` preserves the existing direct-read path. Up to eight distinct HTTPS worker origins are supported. A local reader always remains in the pool. Nodes rotate, saturated or cooling-down nodes are skipped, and at most two attempts fit within the caller's existing deadline. Failed workers, bad deployments, invalid responses and upstream outages fall back to available capacity; upstream `Retry-After` pauses that node for that host. Content errors are not retried as infrastructure failures. Remove an array entry and restart the coordinator to retire a worker without losing inventory, sessions, continuations or follows. Workers hold no durable local state. Unexpected disappearance also triggers bounded fallback.

The coordinator supplies a 2500ms total read budget and reserves 1300ms for an available local fallback when a remote node runs first. That first remote attempt can use up to 1200ms; local fallback takes priority over another remote node. Remote-only reads and remote fallbacks can use the configured 1800ms timeout, bounded by the remaining total budget. Repeated transport failures back off per operation, with one recovery probe, without disabling healthy operations.

### Optional shared ingestion

Set `PROTOCOLS_INGESTION_QUEUE_ENABLED=true` on both the coordinator and remote worker. Each uses `REDIS_URL` pointing to the same Redis database; the coordinator can retain its internal address while the remote uses a reachable private or TLS endpoint. Keep credentials in Dokploy's secret environment. The worker id must match its entry in `PROTOCOLS_READ_WORKERS`.

The coordinator enqueues up to 25 post references per batch. BullMQ consumers on both servers claim distinct batches, hydrate through the official Bluesky adapter, check author recommendation permission, and write bounded temporary snapshots into the shared inventory. Raw stream records remain invisible. The inventory's existing invalidation fences reject results started before a post deletion or author-policy change. Remote hydration reads current source state without a process-local snapshot cache because stream invalidations are owned by the coordinator. Final interest, language, explicit-content and ranking rules remain in the existing recommendation path.

Queue admission falls back to local hydration when Redis is unavailable, enqueueing fails, or at least 256 batches are already waiting, active or delayed. Jobs expire after sixty seconds, retry up to three attempts with exponential backoff, and retain only bounded completion/failure history. Interrupted jobs are reclaimed after their fifteen-second lock expires and the stalled check runs. Queue deliveries can repeat after a crash; inventory writes use canonical post ids and invalidation timestamps.

The coordinator publishes the allowed worker ids with a thirty-second TTL, refreshed every five seconds. Remote consumers check every five seconds and pause when removed, when authorization expires, or when Redis control reads fail. A pause finishes already claimed batches before retiring. Re-adding the id resumes processing. The coordinator remains a consumer even with an empty worker array. Disabling the queue flag on the coordinator restores direct local hydration; remote authorization expires automatically.

Authenticated `/ready` responses include ingestion permission, Redis readiness, and completed/failed batch counts. `ingestion.completed`, `ingestion.retry`, `ingestion.reclaimed`, and storage warnings accompany per-node batch/post metrics. Trace context crosses the queue into hydration spans and the existing OTLP exporter.

For manual deployment, select Dokploy's Docker provider with `ghcr.io/asocialmedia/asm-protocols:latest` and disable automatic deployment on the extra VPS. Merge and wait for CI to publish the new image before clicking Deploy. No separate image or database installation is required.

Request/duration metrics identify node, operation, upstream and status. `worker.started`, `worker.cooldown`, and `worker.unavailable` events identify routing and failover; trace context propagates to workers. Give each region its own service name and OpenObserve streams. Worker logs omit credentials and query values. Monitor unique eligible candidates, 429s, latency and fallback frequency before increasing concurrency. Containers sharing one outbound IP do not create independent upstream quotas, and account limits are unaffected.

## Automated builds and releases

Protocols uses the existing main-branch CI pipeline. Changes under `apps/protocols` select `asm-protocols`; shared package or root dependency changes select it with the other service images. CI builds `linux/amd64` and `linux/arm64` and publishes to `ghcr.io/<repository-owner>/asm-protocols` with `protocols-v<app-version>`, `protocols-sha-<commit>`, and `latest` tags. The GitHub Release lists the published image and its app-specific version.

The existing pre-commit version hook increments both protocols workspaces and updates their root lockfile entries. Service logs, health responses, and telemetry read the app manifest version instead of a hardcoded value. No separate lockfile or manual version bump is needed.

CI runs the real Redis checkpoint test using its Redis service. Repository tests also cover image selection, app-version tags, optional deployment target selection, environment precedence, and release-note metadata.

## Dokploy

Build `apps/protocols/Dockerfile` with the repository root as its context. Set `PROTOCOLS_HOST=0.0.0.0` in the container, port 3012, and the service-specific environment variables above. Use `/health` for container liveness and `/ready` for read readiness; inspect its stream fields separately. Keep the service on the internal application network; no new public domain is necessary.

The existing VPS is the target. Monitor CPU contention with media processing, cache size, upstream 429s, request latency, stream disconnects, and Redis availability before increasing limits. The live Jetstream connection/public read endpoints do not require an API subscription; archive replay is a separate capability and is not enabled here.

Set GitHub secrets `DOKPLOY_PROTOCOLS_APP_ID`, `DOKPLOY_API_URL`, and `DOKPLOY_API_TOKEN` to enable the existing deployment API step for this app. Optional `PROTOCOLS_HEALTH_URL` enables the same observational health probe used by other services. Missing deployment secrets do not prevent image publishing. Keep production Redis, OpenObserve credentials, and the generated internal token in the Dokploy app environment. No workflow build secret is needed for Bluesky public reads or live Jetstream.

The protocol container does not require the Prisma contract, database migration, media tools, or object-store credentials. It installs the filtered production dependency graph from the root lockfile and runs as the unprivileged Bun user.

## Home feed UI

Web and mobile consume `/api/protocols/bluesky/discover` through the web backend. Configure `PROTOCOLS_SERVICE_URL` and the matching `PROTOCOLS_INTERNAL_TOKEN` in the web runtime as well as the protocols service; local web defaults are committed in `apps/web/.env.development`. Neither value is exposed as a public browser/native environment variable.

The source dropdown sits on the right of For you / Latest / Following rather than adding a second tab row. Latest orders the selected content chronologically. Ranked feeds preserve ASM ranking and blend the curated external selection without comparing remote likes to Aura. Native reply groups stay together. Following and community feeds retain their existing membership behavior.

Cards use ASM post spacing, avatar shapes, typography, and action controls, with a small Bluesky indicator beside the handle. They show rich text, images, link previews, quoted context, separate Bluesky counts, and links to the original. Native videos use inline HLS playback and a separate gallery button. A missing thumbnail does not disable playback. Web videos retain their playback controls. Source cards use dedicated ASM interactions and never call native Aura votes or native impression counters. The down arrow records Not interested for that external post; the overflow menu can mute the author in ASM. Signed-in feedback saves only post/author identifiers in Redis, with 90-day retention and a 500-signal cap per account; subsequent discovery responses apply those preferences. Guest feedback lasts for the current session. Both offer Undo. No Bluesky vote, moderation action, or Aura change is sent. Linked Bluesky accounts can also send supported interactions upstream. Standalone Fleets offer an opt-in text thread with a character preview. See [external sources](../../docs/architecture/external-sources.md) for delivery behavior and limits.

Discovery sessions retain unconsumed source candidates and deduplicate originals in the shared temporary Redis cache. Development without Redis uses an 8 MiB / 256-entry memory cache. Continuations expire after fifteen minutes, may be evicted earlier under pressure, and cap at twenty pages; an expired cursor asks the reader to refresh. Complete pages are cached for ten seconds and partial pages for one second. Buffered posts are resolved again before a new page is published so expired snapshots cannot indefinitely serve deleted or edited records. One source failure leaves healthy content available with an inline retry. Client feed bodies stay in memory; the native feed releases them on unmount or after two inactive minutes. Browsing writes no external accounts, posts, media, or interactions to the database or object store.

## Durable interactions and guest abuse controls

The web gateway gives guests a signed, HttpOnly, SameSite browsing cookie, with a one-day lifetime. Normal reading permits 120 protocol reads per minute with a 30-request burst per guest. An account permits 120 reads per minute with a 20-request burst, and 30 writes per minute with a ten-request burst. A broad ingress budget accommodates shared networks: 6,000 reads per minute with a 600-request burst. A service-wide budget and the existing 64-request process cap remain effective when cookies or ingress identities are rotated. No CAPTCHA is added to browsing. These budgets are shared through Redis and return Retry-After; they are not a substitute for origin protection.

Production must put the web origin behind the configured trusted Cloudflare ingress and restrict direct origin access as described in `docker/cloudflare-origin-lockdown.md`. Client-supplied forwarding headers cannot establish a trusted network identity by themselves. `PROTOCOLS_GUEST_SECRET` can be configured separately; otherwise the server-only protocol token signs the guest cookie. Keep it consistent across web replicas. Rotation resets guest cookies but does not bypass ingress or service budgets.

Creating interactions additionally permits at most 1,000 retention-producing actions per account per UTC day. Removing bookmarks/amplifications and deleting comments remain possible when this storage budget is exhausted. No guest mutation retains posts or comments. Mutation bodies reject unknown fields, including client-provided snapshots. Comments are plain text, limited to 1,500 characters, have stable client request IDs, and can be deleted only by their author. Banned accounts cannot write. Source content is fetched by the server before a new interaction; redirects and arbitrary fetch destinations are disallowed. Empty or invalid requests do not create references.

`GET /api/protocols/bluesky/interactions?uri=...` reads a source post and paginated ASM discussion. `POST` accepts explicit bookmark/amplify state, comment creation, and comment deletion. `GET` with `kind=bookmarks` or `kind=amplified` lists the authenticated account's saved or amplified external posts with keyset pagination. Guests can read discussions. The web route `/network/bluesky?uri=...` and native `/external-post` expose local discussions. Web bookmarks include a Bluesky tab; mobile bookmarks link to the saved/amplified Bluesky library.

Deploy the additive `20261016T1137_external_post_interactions` migration before the new web service, and deploy protocols with the batched `/v1/bluesky/posts` read endpoint before enabling these interactions. The three new tables have foreign keys, unique constraints, and pagination/count indexes. Browsing still retains no source posts. Snapshot revalidation erases unavailable remote content while retaining local comments and interactions. The database package disables declaration emission during its no-emit check because generated Prisma migration getters expose nonportable inferred declaration types; migrations themselves remain framework-generated and type-checked.

Native and external web cards share `FeedPostSurface`, including the border, padding, hover surface, and avatar primitive. Native external cards reuse the native post styles and action components. The common `feedAvailability` helper selects one state for all selected sources; a failed source cannot appear above an empty-feed illustration. Healthy content remains visible through partial failures.

## Web search capacity

`GET /v1/bluesky/search?q=software&kind=all` serves public profile and post results; `kind=user` and `kind=post` only read the requested type. The web route is `/api/protocols/bluesky/search`. The ASM route `/api/search/spotlight` also supports `kind=community`. All web responses remain private and non-cacheable at the HTTP layer.

Search uses dedicated Bluesky clients, separate from feed/profile traffic, with no automatic upstream retries and a 2.5-second upstream deadline. `PROTOCOLS_SEARCH_CONCURRENCY` controls the shared public/explicit search queue's active upstream slots (default 16; allowed 1–64). A full search needs two slots. At most 512 additional operations wait for up to five seconds; overload returns HTTP 503 with a retry hint. Raising the limit increases outgoing requests and requires a staging measurement against upstream limits. `/ready` exposes active, queued, rejected, local cache hit, shared cache hit, and coalesced counts for this replica.

Search profiles expire after 30 seconds, posts after 15 seconds, and ASM results after 15 seconds. Cache entries and leases are held in Redis, with an additional bounded in-process cache. Keys include the query, result limit, operation, and explicit-content policy. Publication and release compare the owner token atomically, so an expired lease cannot overwrite another replica's result. Concurrent identical requests coalesce within and across replicas. Redis failures fall back to the bounded local queue. The ASM route admits at most eight simultaneous database search batches. Cached search results contain public data and no per-viewer engagement state; they do not create durable external records.

Run the deterministic component load test with `BUN_CONFIG_MAX_HTTP_REQUESTS=2048 bun apps/protocols/scripts/bench-search.ts`. It uses the real HTTP service and adapters with a simulated 600ms upstream returning six profiles and six posts. Scenarios cover shared queries, cold bursts of 100 and 200 searches, 1,000 distinct queries at 25 searches per second, overload, and an independent feed read during overload. Output is written to `/tmp/asm-search-hardened-load.json`, or `SEARCH_BENCH_OUTPUT`. It makes no requests to Bluesky. The Redis fencing and coalescing checks run with `bun run --cwd apps/protocols test --integration`.

A passing component benchmark is not a release capacity guarantee. Release acceptance still needs a production build on the target deployment resources, representative database size, realistic simultaneous search and feed traffic, real upstream latency/rate-limit behavior, and sustained p95/error-rate and resource monitoring. The 1,000-user target must specify simultaneous activity and searches per second; it does not imply that one replica can complete 1,000 different cold upstream searches at once.

For the initial 2-vCPU / 16GB VPS, use one web and one protocol instance as the measurement baseline. Search guest admission is separate from signed-in limits: one signed HttpOnly browser identity shares an atomic Redis budget of 60 API requests per minute and 24 per ten seconds across both sources. A combined search usually makes two requests. Refused hits do not spend another budget, receive HTTP 429 plus Retry-After, and do not start database or upstream work. Guests receive a retryable 503 if the rate-limit store is unavailable. Existing per-IP API limits still apply.

## Feed authority

The coordinator publishes a feed-health snapshot every ten seconds to the existing Redis. The snapshot expires after 45 seconds. It includes the last Jetstream event received, the source timestamp, the newest post in a bounded sample of eligible inventory, a retained inventory count, ready worker capacity, and recent upstream outcomes. Treat the inventory sample as a freshness signal for the shared pool. The served-page metrics measure freshness separately for each requested feed.

Media Processing publishes safety and enrichment queue age and polls the configured classifier's authenticated `/v1/model` endpoint for queue capacity. High safety pressure suspends new assessments requested by the feed. Text and media with existing safe verdicts remain eligible. Optional enrichment never gates an otherwise eligible feed.

Web and mobile request independent source pages using the same policy. When upstream Bluesky reads are restricted, mixed reads use matching local inventory and cached candidates before falling back to ASM. Explicit Bluesky reads keep their selected source. Missing or expired health data restores independent reads. Ranked feeds use a bounded rolling source mix across new rows and preserve visible row positions. Latest keeps chronological ordering.

Jetstream fills the shared public inventory even without viewers. The coordinator keeps up to 64 shared discovery watches for seven days after their last renewal. Watches are scoped by locale, content policy, mode, and topics. Recently active watches reconcile about every 20 seconds and inactive watches about every minute, subject to provider backoff. Healthy inventory serves these reconciliations locally. Sparse or older pools can use provider reads within the existing concurrency limits. Returning clients refresh feed heads older than five minutes.

Home includes posts from the past seven days in Latest and For You, and from the past two days in Trending. These windows apply to ASM and Bluesky. Older ASM posts remain readable through their links and author profiles.

The coordinator checks configured worker readiness over authenticated HTTPS. Keep worker origins and individual bearer tokens in the coordinator's Dokploy `PROTOCOLS_READ_WORKERS` secret. Keep each worker's own token in its Dokploy `PROTOCOLS_WORKER_TOKEN` secret.

To enable roster changes without a restart, provision a dedicated Redis instance on a private network with no public port. Use TLS for connections that cross hosts. Give its reader and operator distinct random passwords and use an ACL file that persists across restarts. Substitute each password's SHA-256 hash in this ACL file.

```text
user default off resetpass resetkeys resetchannels -@all
user asm_roster_reader on #READER_SHA256 ~asm:{feed-authority}:worker-ids:v2 +get
user asm_roster_operator on #OPERATOR_SHA256 ~asm:{feed-authority}:worker-ids:v2 +get +set +del
```

Set `PROTOCOLS_WORKER_ROSTER_REDIS_URL=redis://asm_roster_reader:<password>@<private-roster-host>:6379/0` on the coordinator only. Store the operator password in the operator's secret store. The shared application cache and the read workers have no roster identity.

The operator can `SET` `asm:{feed-authority}:worker-ids:v2` to a JSON array of approved IDs such as `["us-east"]`. An empty array drains remote routing. Deleting the key restores the environment list. Invalid data and connection failures retain the in-memory selection. After a restart, remote routing waits for a successful roster read. With no roster URL, the coordinator uses its configured workers. Only matching, ready workers receive reads. Only workers reporting healthy ingestion storage are authorized to claim new hydration jobs.

The coordinator ignores the legacy `asm:{feed-authority}:workers:v1` key. If it held worker credentials, rotate those tokens and remove the legacy key after upgrading every coordinator.

In OpenObserve, use `feed.authority.protocols`, `feed.authority.media`, `feed.authority.served`, and `feed.authority.delivered` to distinguish upstream failures, safety pressure, empty policy scopes, post age, and streaks in the displayed feed. Served-page interest counts use explicit profile interests. Signed-in delivery reports contain a bounded prefix of source labels and elapsed time. They omit post IDs and viewer IDs.
