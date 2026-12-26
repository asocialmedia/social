# Distributed feed audit

Reviewed dev commit `6fa606085`. This describes source capabilities. Production placement and production latency require separate verification.

## Deployment and failure boundaries

The Cargo workspace builds separate Axum services for ranking, inference and scheduling. Each can run multiple replicas. The proposed deployment keeps PostgreSQL, authentication, media processing and fallback inference on Alpha. Beta would run web, Redis, the ingestion coordinator, a scheduler and a nearby ranking worker. Delta and the temporary host would each provide ranking, inference and protocol read capacity. Keep a permanent worker in every configured pool. Protocol ingestion and hydration still use the existing TypeScript services.

Ranking workers receive numeric features and request-local group identifiers. They need no database access. Classifiers receive image bytes. The scheduler needs Redis. A local smoke test covered an unreachable ranking worker. The [benchmark record](bench/RESULTS.md) also covers killing a ranking process under load. Neither test proves recovery from losing Redis, PostgreSQL, the only Jetstream reader or an entire production site.

## What runs during a homepage request

1. The web route calls `getPersonalizedFeedPage`. A prepared first page can reuse a snapshot and still applies current visibility checks. A miss runs the full build, including database retrieval.
2. The feed service retrieves recent, followed, semantic, topic, collaborative and trending exploration candidates. Source limits and deduplication exist. The proposed 30/20/15/10/10/10/5 allocation, independent serendipity pool and deficit redistribution are absent.
3. TypeScript builds features including cosine similarity, author and topic affinity, negative feedback and freshness. Existing network and trending paths contain language, regional and engagement signals. These paths do not establish uniform skip, seen-post, bait or cold-start policy across all sources.
4. Rust can score anonymous feature rows and rerank them. It limits author runs, author and topic shares and repeated media keys per page. Constraints relax to fill a page. Matching supplied keys does not detect perceptually similar media. Rayon runs separate tasks in parallel. A single task scores sequentially. Each request owns bounded vectors.
5. Foreground dispatch accepts 256–1200 candidates with a 35 ms client budget. Local ranking handles missing configuration, invalid results, timeouts and unsupported sizes. After a successful cursor request, the route can prepare a new first page in the background with 32–1200 candidates and a 1.2 second budget. Redis protects preparation with a 20 second lease and a single-use pointer lasting 30 seconds.

There is no continuous active-user refresh, arrival-driven incremental update or stale-while-revalidate loop. Rust workers do not compute trending snapshots, topic clusters, collaborative neighbors, SIMD cosine, ANN indexes or perceptual fingerprints. There is no shared candidate arena or Rust experiment assignment layer.

## Scheduling

The scheduler chooses the lowest fraction of occupied permits using configured capacities and rotating ties. Each replica tracks its own load. Foreground and preparation requests have separate budgets. A failed endpoint cools down for three seconds. Ranking can try a second worker. Redis atomically coalesces identical ranking requests and checks the lease token before publishing a short-lived result. The proxy avoids replaying inference POSTs. Existing media and hydration queues retain their own retries.

Ranking uses direct HTTP dispatch. An interrupted request can recompute or fall back locally. No durable queue reclaims that request after the caller dies. There are no ranking consumer groups, worker heartbeats, abandoned-job reclamation, work stealing, weighted fair queues, rendezvous affinity, measured capacity adjustment or AIMD. Lease ownership protects result publication only. Stateless routing requires no elected leader. Multiple scheduler replicas need external health-checked routing and separate admission budgets.

## Classifier

The media service caches external SwiftFormer assessments by content digest and model revision, coalesces duplicate work and resizes to a maximum edge of 512 before submission. The Rust endpoint bounds admission, body size, original dimensions and decoded pixels. It reuses a warmed ONNX session and input buffer with configurable CPU threads. Large direct JPEG uploads can use scaled decoding. The regular 512-pixel path bypasses that optimization. PNG and WebP still use full decoding.

The pinned model serves one image at a time. Dynamic batching and quantized-model accuracy evaluation remain open. Validate scaled decoding on a labeled set near policy thresholds before promotion.

## Next validation

Measure first-page cache hits, candidate query time, feature time, fallback frequency and age of displayed posts. Prioritize durable, coalesced refresh jobs for recently active users. Keep user-to-job mappings on trusted hosts. Test worker death before publication, duplicate delivery, stale permissions and temporary host removal. Compare freshness, diversity, dismissals and latency against the existing feed before changing source weights.
