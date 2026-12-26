# Distributed feed and worker rollout

The Rust executables live in services/recsys, services/classifier and services/scheduler. Each has an independent Docker target. See [operations](README.md) for configuration, host placement and rollout. PostgreSQL credentials and raw profiles stay with the trusted application. Worker RPCs contain numeric features, group identifiers and optional source membership. The affinity header is an HMAC used only by the scheduler.

## Feed preparation

With ASM_FEED_REFRESH=1 web replicas share BullMQ refresh jobs. A job survives the originating request and uses Redis locks, stall detection and retries. The active profile expires after two minutes of inactivity. Each refresh rebuilds a snapshot every 24 seconds. Network-specific feeds prepare a single-use generation for the current profile revision. Preparation stops before observation tokens or served-history writes. A recent standard feed snapshot may be served during refresh. The read path applies the same eligibility predicate as retrieval, selects visible IDs and hydrates page details. It skips feature queries and session/profile retrieval on a hit. A miss still performs synchronous work.

The trusted application computes cosine similarity, profile weights, time decay, geography, negative feedback, media affinity, social proof and collaborative retrieval. Rust scores the anonymous rows in parallel and enforces per-page author, topic and duplicate-media constraints. Diversity constraints relax when necessary to fill the page.

Set ASM_FEED_MIX=1 to apply weighted source selection on Rust ranking workers. Deploy matching workers and scheduler first. ASM_FEED_WEIGHTS defaults to 30,20,15,10,10,10,5 for semantic, followed, recent, trending, collaborative, topical and serendipity candidates. Each value is an integer from 0 to 255. At least one weight must be positive. Serendipity samples unfamiliar authors deterministically per user and day. Candidate overlap is removed and empty pool shares are redistributed. Weights influence ordering before diversity. Local fallback applies the same pool selection when mixing is enabled.

## Scheduling and limitations

The scheduler routes to the least utilized available worker. Equal-load choices can use weighted rendezvous affinity. Failures halve the concurrency window, trigger a cooldown and allow another ranking attempt. Successful requests grow the window up to the configured capacity. Each replica measures its own outstanding requests. Separate live and background budgets bound admission. Redis claims coalesce duplicate rankings and fence publication. Queue workers renew ownership independently. A failed inference POST stays with the media queue for retry.

Public native and Bluesky topic features use a shared versioned cache keyed by text, declared tags and languages. Changes trigger recomputation on the next read. Authorization stays on the trusted server. Publication events can advance refresh for active readers. Candidate deltas reduce retrieval work, but ranking still processes the selected pool.

Each scheduler pool gives pending interactive, refresh and backfill requests relative weights of 8, 3 and 1. Trusted callers opt into the lowest priority with `x-asm-workload: backfill` on preparation or proxy requests. A slow rank can race a second worker halfway through its deadline. Each pool permits one such hedge and reserves live capacity. The first valid permutation wins. This policy operates within a scheduler replica. Redis coordinates duplicate suppression across replicas.

SQL retrieval, vector similarity, trending and topic extraction still run on trusted infrastructure. Protocol and media queues retain independent ownership. See [standbys](recovery/README.md) for recovery and [classifier measurements](bench/RESULTS.md) for the offline accuracy gate.

## Validation before enabling

Measure first-page hit rate, query cost, fallback frequency, feed age, diversity and dismissals. Test a worker removal, duplicate delivery, new visibility restrictions and stalled jobs. Compare safety decisions against a representative labeled set before model changes. Direct JPEG benchmarks do not measure the media worker's 512-pixel path or homepage latency.
