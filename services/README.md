# Rust worker operations

The Cargo workspace produces three independent binaries. Use the repository root as the Docker context and select a target in [the worker Dockerfile](../services/classifier/Dockerfile). Pin the deployed image by digest. The classifier keeps the existing GHCR repository. The other repositories are `ghcr.io/asocialmedia/asm-recsys` and `ghcr.io/asocialmedia/asm-scheduler`.

| Binary | Port | Configuration | Role |
| --- | --- | --- | --- |
| recsys | 3015 | RECSYS_API_TOKEN, RECSYS_THREADS (default 2) | Computes weighted scores and diversified permutations on bounded Rayon threads |
| classifier | 3014 | CLASSIFIER_API_TOKEN, CLASSIFIER_THREADS (default 1) | SwiftFormer CPU inference with a single active session |
| scheduler | 3016 | SCHEDULER_API_TOKEN, REDIS_URL, RECSYS_WORKERS, RECSYS_API_TOKEN | Routes authenticated requests, coalesces equivalent rankings and retries a failed ranking on another available node |

Use separate random bearer credentials of at least 32 characters per role. Isolate listeners on a private network behind TLS. Never expose Redis or unencrypted worker ports publicly. The scheduler accepts HTTPS origins, loopback HTTP and the named development containers. Disable public ingress to these services. `/health` and `/ready` expose process status. Monitor successful authenticated calls separately to catch worker outages. The classifier probes succeed only after model verification and warmup.

## Rollout

1. Start at least one permanent recsys worker near Beta. Set RECSYS_WORKERS on each scheduler to comma-separated HTTPS origins. Use RECSYS_CAPACITY_0 and RECSYS_API_TOKEN_0 to override the first node's concurrency and key. Subsequent indices start at 1. The same suffixes apply to the other pools. Default admission is four per node per scheduler replica. Divide the budget among replicas.
2. Run schedulers on permanent hosts behind a private health-checked endpoint. Give their Redis identity access to `asm:rank:v2:*` and the connection, EVAL, GET, SET and DEL commands. Redis leases coalesce concurrent requests across schedulers. Publication checks the lease holder. Ranking is idempotent and can recompute after a crash. Cache entries expire after two seconds.
3. For distant regions configure PREPARE_WORKERS and PREPARE_API_TOKEN. Put Delta and the temporary host here. Foreground attempts have a 15 ms deadline each. Background attempts allow 500 ms each. A failed worker cools down for three seconds. The scheduler balances outstanding requests against configured capacity and rotates ties. Keep a permanent background worker. Omitting PREPARE_WORKERS shares the foreground pool.
4. Set ASM_SCHEDULER_URL and ASM_SCHEDULER_TOKEN on web. The latter matches SCHEDULER_API_TOKEN. Web owns the database, authorization, feature extraction, embeddings, profile data and final hydration. Only anonymous equality groups and optional numeric features cross the ranking boundary. The final order must be a permutation of the caller's candidates. Pools outside 256–1200, invalid responses and calls exceeding 35 ms use local ranking. The active reader's next For You snapshot can be prepared after a cursor response. A Redis lease limits preparation to once per scope per 20 seconds. A prepared pointer expires in 30 seconds and is consumed once. Fresh visibility and dismissal checks still run before serving. The preparation path accepts 32–1200 candidates and allows 1.2 seconds.
5. Optionally configure CLASSIFIER_WORKERS, CLASSIFIER_API_TOKEN and SCHEDULER_CLASSIFIER_TOKEN. Point MEDIA_CLASSIFIER_URL at the private scheduler origin and MEDIA_CLASSIFIER_API_TOKEN at its classifier credential. Preserve the existing gateway as the rollback target. A failed inference POST is never replayed by the proxy. The existing media queues retain durable retry ownership.
6. Optionally configure READER_WORKERS, READER_API_TOKEN and SCHEDULER_READER_TOKEN. Register the HTTPS scheduler URL with a trailing `/reader` as a PROTOCOLS_READ_WORKERS entry using its dedicated reader credential. It represents public read capacity only. Keep direct permanent hydration workers and the coordinator configured. The coordinator alone reads Jetstream.
7. Remove temporary origins and credentials from the pools before decommissioning. Rotate the attachment keys. No worker needs database credentials or persistent storage. Redis, the database and the Jetstream coordinator remain shared dependencies. Removing web scheduler configuration restores local ranking. Restore the previous media and reader URLs before taking schedulers offline.

## Local verification

Use the pinned Rust toolchain with Cargo, Clippy and rustfmt, a C/C++ toolchain, CMake, Bun and k6. Run `bun run check`, `bun run check-types` and `bun run test`. The isolated Rust suite is `bun run test:rust`. Start a disposable Redis on loopback and run `ASM_SMOKE_REDIS_PORT=6379 bash services/bench/smoke.sh`. The smoke test uses ports 19114–19116, checks model inference and malformed inputs and compares personalized scoring with the TypeScript reference while one configured ranking target is unavailable. Run on Linux x64 with a free port range.

For interactive development use `docker compose -f docker/docker-compose.dev.yml --profile ranking up -d redis-dev recsys-dev scheduler-dev`. The development tokens in Compose are local fixtures. Set the web scheduler URL to http://127.0.0.1:3016. Run `PORT=3016 TOKEN="$ASM_SCHEDULER_TOKEN" bun run bench:rust` with k6 installed. To exercise inference set PORT to the classifier port, TOKEN to its local test token and IMAGE to an absolute path to a benign white JPEG. Use VUS and DURATION to control load. The k6 script only connects to loopback.

Set OTEL_SERVICE_NAME, OTEL_EXPORTER_OTLP_ENDPOINT and OPENOBSERVE_LOG_STREAM for each service. The exporter sends aggregate request counts and mean duration without request bodies. Watch for saturation, worker cooldowns, fallbacks and model errors. Recheck latency and memory on each actual VPS before raising concurrency.

## Local Rust checks

Enter the development shell and run `bunx lefthook install` once. For Rust changes the commit hook checks TOML formatting and syntax with Taplo and loads the Bacon jobs. Run `taplo fmt` to fix formatting. The repository check runs rustfmt and Clippy with warnings denied. The type check includes all Cargo targets. The push hook runs the locked Rust tests for affected files. Run `bacon clippy`, `bacon test` or `bacon toml` for interactive feedback. Install NASM before compiling for SIMD-enabled JPEG decoding.

## Build and deployment

The three binary packages live under `services/{classifier,recsys,scheduler}`. Shared code lives in `crates/{common,contracts,coordination,database,inference,ranking,telemetry}`. The database crate handles Redis connections and ownership scripts. PostgreSQL access stays with the trusted application. The workspace pins nightly-2026-12-23. Use `devenv shell` for Bun 1.5.0 and the rust-check, rust-fmt, rust-test and rust-watch commands.

On a successful main push the worker workflow builds multi-architecture GHCR manifests, verifies the existing Dokploy application ID and repository, then deploys the immutable digest. Configure Docker-source applications using the matching GHCR repository before enabling a target. Missing application IDs skip individual deployments. Set the following GitHub Actions secrets for the hosts in use.

| Host | Credential prefix for _API_URL and _API_TOKEN | Application ID secrets |
| --- | --- | --- |
| Beta | DOKPLOY_LINODE | DOKPLOY_BETA_RECSYS_APP_ID and DOKPLOY_BETA_SCHEDULER_APP_ID |
| Alpha | DOKPLOY | DOKPLOY_ALPHA_SCHEDULER_APP_ID and existing old-primary worker IDs |
| Delta | DOKPLOY_US_EAST | DOKPLOY_DELTA_RECSYS_APP_ID and existing US East worker IDs |
| Temporary | DOKPLOY_TEMP | DOKPLOY_TEMP_RECSYS_APP_ID, DOKPLOY_TEMP_CLASSIFIER_APP_ID and DOKPLOY_TEMP_PROTOCOLS_APP_ID |

Temporary deployment failures do not block permanent deployments. Remove the temporary IDs and worker pool entries before expiry. CI triggers deployment asynchronously. Verify readiness and authenticated inference separately.

## Active feed preparation

Set ASM_FEED_REFRESH=1 on trusted web replicas with the scheduler URL and token configured. Each replica accepts two concurrent BullMQ jobs. Queue Redis holds opaque identifiers. State Redis retains a scoped profile for at most two minutes after the last authenticated page request. Admission is capped at 512 active scopes. Workers prepare a new first page every 24 seconds while active. Readers can reuse the previous snapshot for 30 seconds and still check permissions. Without this flag, only cursor requests prepare a single-use first page. Disable the flag across web replicas to stop refreshing. Keep queue and state Redis private.
