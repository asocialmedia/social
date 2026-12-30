# Rust worker operations

The Cargo workspace produces three independent binaries. Use the repository root as the Docker context and select a target in [the worker Dockerfile](../services/classifier/Dockerfile). Pin the deployed image by digest. The classifier keeps the existing GHCR repository. The other repositories are `ghcr.io/asocialmedia/asm-recsys` and `ghcr.io/asocialmedia/asm-scheduler`.

| Binary | Port | Configuration | Role |
| --- | --- | --- | --- |
| recsys | 3015 | RECSYS_API_TOKEN, RECSYS_THREADS (default 1–2) | Computes weighted scores and diversified permutations on bounded Rayon threads |
| classifier | 3014 | CLASSIFIER_API_TOKEN, CLASSIFIER_THREADS (default 1) | SwiftFormer CPU inference with a single active session |
| scheduler | 3016 | SCHEDULER_API_TOKEN, REDIS_URL, RECSYS_WORKERS, RECSYS_API_TOKEN | Routes authenticated requests, coalesces equivalent rankings and retries a failed ranking on another available node |

Use separate random bearer credentials of at least 32 characters per role. Isolate listeners on a private network behind TLS. Never expose Redis or unencrypted worker ports publicly. The scheduler accepts HTTPS origins, loopback HTTP and the named development containers. On Dokploy, local HTTP also supports the Beta recsys service on 3015 and dedicated Alpha and Beta rank links on 13015–13017. Use pinned encrypted tunnels between hosts and keep those ports unpublished. Disable public ingress to these services. `/health` and `/ready` expose process status. Monitor successful authenticated calls separately to catch worker outages. The classifier probes succeed only after model verification and warmup.

## Rollout

1. Start at least one permanent recsys worker near Beta. Set RECSYS_WORKERS on each scheduler to comma-separated HTTPS origins. Use RECSYS_CAPACITY_0 and RECSYS_API_TOKEN_0 to override the first node's concurrency and key. Subsequent indices start at 1. The same suffixes apply to the other pools. Default admission per node per scheduler replica is two rankings, one inference or four reads. Divide the budget among replicas.
2. Run schedulers on permanent hosts behind a private health-checked endpoint. Give their Redis identity access to `asm:rank:v2:*` and the connection, EVAL, GET, SET and DEL commands. Redis leases coalesce concurrent requests across schedulers. Publication checks the lease holder. Ranking is idempotent and can recompute after a crash. Cache entries expire after two seconds.
3. For distant regions configure PREPARE_WORKERS and PREPARE_API_TOKEN. Put Delta and the temporary host here. Foreground workers share a 15 ms deadline. One dedicated scheduler slot can recover failed live scores with the same Rust implementation until 25 ms after handler entry. Background workers share a separate 500 ms deadline. A failed worker cools down for three seconds. The scheduler balances outstanding requests against configured capacity and rotates ties. Keep a permanent background worker. Omitting PREPARE_WORKERS shares the foreground pool.
4. Set ASM_SCHEDULER_URL and ASM_SCHEDULER_TOKEN on web. The latter matches SCHEDULER_API_TOKEN. Web owns the database, authorization, feature extraction, embeddings, profile data and final hydration. Only anonymous equality groups and optional numeric features cross the ranking boundary. The final order must be a permutation of the caller's candidates. Pools outside 256–1200, invalid responses and calls exceeding 35 ms use local ranking. The active reader's next For You snapshot can be prepared after a cursor response. A Redis lease limits preparation to once per scope per 20 seconds. A prepared pointer expires in 30 seconds and is consumed once. Fresh visibility and dismissal checks still run before serving. The preparation path accepts 32–1200 candidates and allows 1.2 seconds.
5. Optionally configure CLASSIFIER_WORKERS, CLASSIFIER_API_TOKEN and SCHEDULER_CLASSIFIER_TOKEN. Point MEDIA_CLASSIFIER_URL at the private scheduler origin and MEDIA_CLASSIFIER_API_TOKEN at its classifier credential. Preserve the existing gateway as the rollback target. A failed inference POST is never replayed by the proxy. The existing media queues retain durable retry ownership.
6. Optionally configure READER_WORKERS, READER_API_TOKEN and SCHEDULER_READER_TOKEN. Register the HTTPS scheduler URL with a trailing `/reader` as a PROTOCOLS_READ_WORKERS entry using its dedicated reader credential. It represents public read capacity only. Keep direct permanent hydration workers and the coordinator configured. The coordinator alone reads Jetstream.
7. Remove temporary origins and credentials from the pools before decommissioning. Rotate the attachment keys. No worker needs database credentials or persistent storage. Redis, the database and the Jetstream coordinator remain shared dependencies. Removing web scheduler configuration restores local ranking. Restore the previous media and reader URLs before taking schedulers offline.

## Local verification

Use the pinned Rust toolchain with Cargo, Clippy and rustfmt, a C/C++ toolchain, CMake, Bun and k6. Run `bun run check`, `bun run check-types` and `bun run test`. The isolated Rust suite is `bun run test:rust`. Start a disposable Redis on loopback and run `ASM_SMOKE_REDIS_PORT=6379 bash services/bench/smoke.sh`. The smoke test uses ports 19114–19116, checks model inference and malformed inputs and compares personalized scoring with the TypeScript reference while one configured ranking target is unavailable. Run on Linux x64 with a free port range.

For interactive development use `docker compose -f docker/docker-compose.dev.yml --profile ranking up -d redis-dev recsys-dev scheduler-dev`. The development tokens in Compose are local fixtures. Set the web scheduler URL to http://127.0.0.1:3016. Run `PORT=3016 TOKEN="$ASM_SCHEDULER_TOKEN" bun run bench:rust` with k6 installed. To exercise inference set PORT to the classifier port, TOKEN to its local test token and IMAGE to an absolute path to a benign white JPEG. Use VUS and DURATION to control load. The k6 script only connects to loopback.

## Local Rust checks

Enter the development shell and run `bunx lefthook install` once. For Rust changes the commit hook checks TOML formatting and syntax with Taplo and loads the Bacon jobs. Run `rust-fmt` to format the workspace using `config/rust/taplo.toml`. The repository check runs rustfmt and Clippy with warnings denied. The type check includes all Cargo targets. The push hook runs the locked Rust tests for affected files. Run `rust-watch`, `rust-watch test` or `rust-watch toml` for interactive feedback using `config/rust/bacon.toml`. Local Cargo output lives in `.cache/cargo`. The smoke runner asks Cargo for the target directory so custom target paths also work. Install NASM before compiling for SIMD-enabled JPEG decoding.

## Build and deployment

The three binary packages live under `services/{classifier,recsys,scheduler}`. Shared code lives in `crates/{common,contracts,coordination,database,inference,ranking,telemetry}`. The database crate handles Redis connections and ownership scripts. PostgreSQL access stays with the trusted application. The workspace pins nightly-2026-12-23. Use `devenv shell` for Bun 1.5.0 and the rust-check, rust-fmt, rust-test and rust-watch commands.

Each service owns its version in `services/<service>/Cargo.toml`. The pre-commit hook follows workspace dependencies in `Cargo.lock` and increments affected service versions once, including the classifier’s Bun metadata. A shared ranking change selects recsys, while a telemetry change selects all three. Shared build inputs and dependency lock changes conservatively select all services.

CI compiles selected packages together on one native runner per architecture. Cargo caches the registry and release outputs by architecture, toolchain and lockfile. Separate jobs package the resulting binaries, validate the multi-architecture index and publish `<service>-v<version>`, `<version>` and `sha-<commit>` tags. The OTLP resource includes the same Cargo version as `service.version`.

On a successful main push the worker workflow builds multi-architecture GHCR manifests, verifies the existing Dokploy application ID and repository, then deploys the immutable digest. Configure Docker-source applications using the matching GHCR repository before enabling a target. Missing application IDs skip individual deployments. Set the following GitHub Actions secrets for the hosts in use.

| Host | Credential prefix for _API_URL and _API_TOKEN | Application ID secrets |
| --- | --- | --- |
| Beta | DOKPLOY_LINODE | DOKPLOY_BETA_RECSYS_APP_ID, DOKPLOY_BETA_SCHEDULER_APP_ID and DOKPLOY_BETA_SCHEDULER_ROUTER_APP_ID |
| Alpha | DOKPLOY | DOKPLOY_ALPHA_SCHEDULER_APP_ID and existing old-primary worker IDs |
| Delta | DOKPLOY_US_EAST | DOKPLOY_DELTA_RECSYS_APP_ID and existing US East worker IDs |
| Temporary | DOKPLOY_TEMP | DOKPLOY_TEMP_RECSYS_APP_ID, DOKPLOY_TEMP_CLASSIFIER_APP_ID and DOKPLOY_TEMP_PROTOCOLS_APP_ID |

The Beta router is a private, digest-pinned HAProxy application with no domains or published ports. CI starts it when idle after submitting both scheduler deployments. It checks /ready on Beta and uses Alpha over the pinned link as backup. A running router stays in service. Remove its ID from Actions to keep it offline during maintenance. Use the internal router name on port 3016 only after an authenticated rank request succeeds.

Temporary deployment failures do not block permanent deployments. Remove the temporary IDs and worker pool entries before expiry. CI triggers deployment asynchronously. Verify readiness and authenticated inference separately.

## Active feed preparation

Set ASM_FEED_REFRESH=1 on trusted web replicas with the scheduler URL and token configured. Each replica accepts one concurrent BullMQ job below four cores and two otherwise. Queue Redis holds opaque identifiers. State Redis retains a scoped profile for at most two minutes after the last authenticated page request. The shared limiter defaults to two jobs per second per local slot. Set ASM_REFRESH_PER_SECOND (1–32) identically across replicas. Admission allows 20 seconds of work up to 512 scopes. Eligible native publications can advance one second of recently active jobs every six seconds. Up to twelve normalized interests route publications to matching readers and readers without a topic filter. Votes and deletions still notify clients without waking recommendation jobs. For personalized preparation, the first retrieval supplies a 30-second base window. Subsequent updates retrieve newer candidates for the same policy, topics and served history, then recheck visibility and rerank the merged IDs. Workers prepare a new first page every 24 seconds while active. Readers can reuse the previous snapshot for 30 seconds and still check permissions. Without this flag, only cursor requests prepare a single-use first page. Disable the flag across web replicas to stop refreshing. Keep queue and state Redis private.

## CPU and telemetry

Rust uses available parallelism visible inside the process. The ranking pool defaults to one compute thread on two cores and two threads on four cores. Override with RECSYS_THREADS only after measuring queue latency. Each binary uses one Tokio event loop. Classification runs on a separate inference thread with one ONNX intra-op thread by default and spinning disabled. A one-CPU container clamps CLASSIFIER_THREADS to one. The CPU reservation is shared with other services on each host. Keep the fallback classifier on Alpha. Use one ranking thread on Beta if web and ingestion are busy.

The OpenTelemetry SDK exports OTLP/HTTP protobuf logs, metrics and traces in batches. Set OTEL_SERVICE_NAME to the role, OTEL_SERVICE_INSTANCE_ID to a stable node identifier and OTEL_DEPLOYMENT_ENVIRONMENT to the deployment environment. Set OTEL_EXPORTER_OTLP_ENDPOINT to a private collector base URL or an OpenObserve organization URL ending in /api/default. Use HTTPS outside the private development network. Supply OTEL_EXPORTER_OTLP_HEADERS or OPENOBSERVE_USER and OPENOBSERVE_PASSWORD through secrets. The SDK accepts signal-specific OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, OTEL_EXPORTER_OTLP_METRICS_ENDPOINT and OTEL_EXPORTER_OTLP_TRACES_ENDPOINT overrides.

OPENOBSERVE_LOG_STREAM, OPENOBSERVE_METRIC_STREAM and OPENOBSERVE_TRACE_STREAM default to asm_<role>_logs, asm_<role>_metrics and asm_<role>_traces. Request histograms use bounded routes and HTTP status. Summaries report totals and mean time every 30 seconds while active. W3C traceparent links scheduler calls to workers. Root spans default to 1% sampling. Set OTEL_TRACES_SAMPLER_ARG to a ratio between 0 and 1, OTEL_TRACES_SAMPLER to always_off or always_on for overrides, or OTEL_SDK_DISABLED=true to stop remote export. The shutdown path flushes all providers.

Run `bun --no-env-file services/bench/otel-smoke.ts` with a local test Redis to check authentication, binary OTLP, all nine role/signal streams and service behavior using a loopback receiver.

## Routing under load

The scheduler compares normalized in-flight load across up to 16 eligible origins. It breaks ties using 5 ms bands of exponentially smoothed response time (one eighth weight on the latest sample), then user affinity. Every sixteenth selection ignores latency so recovered origins can receive traffic. A retry shares the original worker deadline. Classification POST requests are never retried by the proxy.

With a shared ranking pool, background work leaves the last slot on each multi-slot worker for interactive traffic. Configure PREPARE_WORKERS separately for Delta and temporary capacity when available. Set an indexed capacity such as PREPARE_CAPACITY_1=0 and roll the schedulers before removing that origin. Keep at least one permanent origin enabled in each configured pool. A zero capacity omits the origin on startup and preserves all other credential indices.

## Session experiment

Set ASM_FEED_FATIGUE=1 with RECOMMENDATION_EXPERIMENT_PERCENT between 0 and 100 on all web replicas. The session-v1 treatment counts distinct impressions in the last 30 minutes when building a profile. Repeated author and topic exposure reduces visibility by at most 35%. A small exploration adjustment favors relevant unfamiliar authors when no negative preference applies. The existing profile TTL can delay changes. Control and treatment have separate snapshot scopes. Compare paired impressions, skips, comments, dwell time and saves in the experiment report. Leave this flag off until the control sample is large enough.

## PostgreSQL 19 and recovery

Development, integration containers and the recovery drill target PostgreSQL 19.0. The Prisma 8.0.1 adapter exports capability presets through postgres18. That preset describes the contract's required feature set. It does not select the database binary. Retain it until Prisma provides a tested 19 preset.

Run `bash scripts/testing/operations/recovery-drill.sh` in devenv from the root. The drill starts temporary password-protected loopback databases, verifies a physical backup, streams a new row, stops the original writer, promotes the standby and checks a second write. It repeats the handoff with an append-only Redis replica and verifies that an expired Jetstream owner cannot advance the cursor. It uses generated credentials, ignores deployed endpoints and removes only its own data.

Run `psql -X -v ON_ERROR_STOP=1 -f scripts/maintenance/sql/pg19-plan-cost.sql` against a monitored database with pg_stat_statements preloaded and the PostgreSQL 19 extension installed. Review generic and custom plan calls alongside execution cost and temporary writes. The report excludes query text. Counts accumulate until reset. Compare successive samples before investigating a plan change.

### Production prerequisites

- Keep standbys and recoverable backups on permanent storage in a separate failure domain. Restore a backup independently and check replay lag against the accepted loss window before switching writers.
- Maintain separate replication and stable writer endpoints for PostgreSQL, queue Redis and state Redis. Keep the routing and storage credentials off temporary workers. Fence the old writer before promotion and verify recovery of queued writes, sessions and cursors before admitting traffic. Asynchronous replication can lose acknowledged writes.
- A standby coordinator must use the same Jetstream endpoint, filters and checkpoint Redis as the primary. Verify a single lease owner and monotonic cursor after failover. Rebuild the old primary from the new writer before reconnecting it.
- The drill never promotes deployed databases or provisions live replicas. A successful drill does not verify the scheduled production backup.

The active-scope ceiling also follows the rolling per-slot preparation cost and up to one second of queue delay. Samples expire after one minute and the configured rate remains a hard upper bound. Existing readers can renew while admission shrinks. The CI smoke test starts a second preparation worker on port 19118, removes it after successful ranking, then submits eight distinct requests and verifies the full order on the permanent worker.

## Native scoring rollout

Upgrade recsys workers first and then the schedulers. Enable ASM_NATIVE_SCORING=1 on web replicas after verifying the extended contract. The web service computes features and filters content. It sends only equality groups, numeric features, source masks and numeric modifiers for exploration, topic affinity, guest quality, prior exposure and demotion. Workers apply final scoring, pool mixing and diversity. Local fallback handles small pools, deadlines and rollout incompatibilities. Disable ASM_NATIVE_SCORING to return to local scoring. ASM_FEED_MIX independently enables seven-source mixing.
