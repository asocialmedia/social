# Worker release candidate

The following Linux amd64 images were published to GHCR with tag `rust-candidate-0b9e52a9878f`. Each registry manifest's config digest matched the local image used for testing.

| Repository | Registry manifest |
| --- | --- |
| ghcr.io/asocialmedia/asm-classifier | `sha256:ed69d0894ae5901dc9ccb538ee7c42482705828829a6b9f88f80295a4204f6c9` |
| ghcr.io/asocialmedia/asm-recsys | `sha256:d2b70e4c92e77cefb2ad610218d017d6ad4b50b68ad001df812e0e345c6516d2` |
| ghcr.io/asocialmedia/asm-scheduler | `sha256:63debf61c1ca1aef5ee3e8171984b112054a52f62bd1a1fda85ec287a8daf967` |

## Local measurements

k6 2.4.0 used four virtual users for ten seconds per case on 26 December 2026. The two classifier containers ran one inference thread each with a 256 MiB memory ceiling and the same model checksum. Each request submitted a white JPEG. The scheduler test used an isolated Redis instance, one reachable ranking worker and one unavailable worker. Requests varied the first author's group in a 500-row synthetic pool. The container runtime used loopback port forwarding. Tests ran on a development machine with concurrent test activity. These short samples cannot predict production throughput.

| Target | Requests | Requests/s | p95 |
| --- | --: | --: | --: |
| Bun classifier, 640 × 480 | 389 | 38.57 | 127.68 ms |
| Rust classifier, 640 × 480 | 458 | 45.50 | 106.29 ms |
| Bun classifier, 4000 × 4000 | 361 | 35.73 | 137.05 ms |
| Rust classifier, 4000 × 4000 | 275 | 27.14 | 162.15 ms |
| Rust recsys | 36,259 | 3,626 | 0.59 ms |
| Rust scheduler including recsys and Redis | 18,853 | 1,885 | 2.27 ms |

All checks passed. The Rust classifier was faster on the smaller image and slower on the large image. The original Rust resize implementation processed 10.3 large images per second in a separate two-client test. SIMD resizing reached 27.0 in the same test. That build decoded large JPEGs at full resolution.

Peak cgroup memory over the local test sessions was 256 MiB for Bun, 182.1 MiB for the Rust classifier, 19.8 MiB for recsys and 32.6 MiB for the scheduler. These measurements include charged file cache. The Bun figure reached the configured cap. No out-of-memory termination was observed. Redis runs separately.

In a separate 12-second local test using three clients, the scheduler started with two ranking processes. One was forcibly stopped after four seconds. All 20,033 requests returned valid-length permutations with p95 latency of 1.32 ms. This covers stateless worker loss only. The separate smoke test compared the exact order of 500 personalized candidates against the TypeScript algorithm and checked reader credential isolation, API limits and real model inference.

Four benign samples kept the same label as Bun. The largest absolute probability delta for the final implementation was below 0.004. These samples cannot establish classification accuracy or equivalence near policy thresholds. Require labeled validation and monitor real feed freshness before promotion. The benchmark measures worker endpoints and excludes PostgreSQL candidate retrieval, UI rendering and cross-region network time.

## Scaled JPEG decoding on dev

The GHCR candidate above predates this change. In a separate paired host test, k6 submitted the same white 4000 × 4000 JPEG directly to each Rust release binary with four clients for ten seconds. The original decoder passed 307 checks at 30.32 requests/s and 138.63 ms p95. The scaled decoder passed 463 checks at 45.95 requests/s and 92.56 ms p95. Each request ran inference. These measurements exclude network fetch and cache lookup. The host test is separate from the container measurements above.

The decoder checks the original dimensions before scaling. JPEGs with a short edge of at least 896 pixels can use reduced-resolution decoding before bilinear resizing. PNG and WebP still decode at full resolution. Scaled decoding can change model inputs. Validate borderline decisions on labeled images before production rollout.

## Dynamic batching

A local release build with the pinned nightly, four k6 clients, one inference thread and a white 512 × 512 JPEG ran for ten seconds per maximum batch size. The classifier drained only requests already waiting. Every check passed. Peak RSS was measured from Linux VmHWM.

| Maximum batch | Checks | Requests/s | p95      | Peak RSS  |
| ------------- | ------ | ---------- | -------- | --------- |
| 1             | 570    | 56.63      | 74.90 ms | 111.1 MiB |
| 2             | 564    | 56.19      | 75.25 ms | 108.9 MiB |
| 4             | 548    | 54.54      | 76.94 ms | 137.7 MiB |

Keep the default of one. Larger batches showed no throughput gain on this CPU. Recheck on the intended hardware before increasing CLASSIFIER_MAX_BATCH.

## CPU affinity under mixed load

Two k6 clients submitted 500-row ranking tasks through the scheduler while two other clients submitted white 512 × 512 JPEGs to SwiftFormer. Each run lasted ten seconds. All three release binaries shared the same CPU affinity. Redis and k6 ran outside that constraint. Remote telemetry was disabled. All 28,148 checks passed.

| CPUs | Ranking requests/s | Ranking p95 | Images/s | Inference p95 |
| ---- | ------------------ | ----------- | -------- | ------------- |
| 2    | 1179.61            | 1.34 ms     | 43.76    | 48.27 ms      |
| 4    | 1543.64            | 1.02 ms     | 47.38    | 45.93 ms      |

The classifier used approximately 107 MiB resident memory. Ranking and scheduler each used under 15 MiB. These local CPU-affinity runs exclude candidate retrieval, remote network latency, other VPS tenants and quota throttling.

## Exact-content cache and batch sweep

Local Linux release binaries, one CPU inference thread, five seconds per setting. The k6 fixture was a 512 × 512 white JPEG. Each request carries a distinct JPEG comment to force a cache miss. Four virtual users produced the following results.

| Maximum batch | Requests/s |      p95 | Failed |
| ------------- | ---------: | -------: | -----: |
| 1             |      57.02 | 74.15 ms |  0/289 |
| 2             |      55.30 | 77.58 ms |  0/280 |
| 4             |      49.07 | 99.43 ms |  0/248 |
| 8             |      52.55 | 81.61 ms |  0/264 |

The maximum is a ceiling. Four clients cannot fill a batch of eight. With IMAGE_MODE=cached and one fixed payload, 140,532 requests succeeded at 0.19 ms p95. That result measures local cached responses, including HTTP overhead. The inference thread retains up to 512 validated verdicts keyed by exact SHA-256 bytes for the lifetime of a single verified model. Perceptual hashes never confer a safety verdict.

Before considering a different model, run `bun --no-env-file services/bench/accuracy.ts < labels.jsonl` on paired outputs. Each record needs a unique id, truth, reference and candidate, using SFW, NSFW or NSFL labels. This preliminary gate requires at least 100 samples per class and rejects new unsafe-to-safe regressions or increased per-class error counts. It does not establish representativeness or statistical equivalence. No labeled dataset or quantized model was used here.

With twelve clients and CLASSIFIER_QUEUE_LIMIT=16, the same sweep at batch ceilings 1, 2, 4 and 8 achieved 57.37, 54.55, 53.46 and 51.15 requests/s. Corresponding p95 latencies were 214, 233, 236 and 320 ms. All 1,118 requests succeeded. Keep the default ceiling of one on this workload.

## Partial INT8 evaluation

Use the pinned SwiftFormer download and the ONNX Runtime shared library from the worker smoke test. Run from the repository root with a trusted local JSONL manifest containing one image path and one reviewed truth label per line, for example `{"path":"fixtures/example.jpg","truth":"SFW"}`. The candidate only quantizes MatMul and Gemm weights. Convolutions stay in floating point.

```sh
set -euo pipefail
work=$(mktemp -d)
uv run --no-project --with onnxruntime==1.32.0 --with onnx==1.24.0 python services/bench/quantize.py "$work/candidate.onnx"
export ORT_DYLIB_PATH="$PWD/node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime.so.1"
cargo run --release -p asm-classifier --example accuracy -- "$work/candidate.onnx" < "$MANIFEST" > "$work/evidence.jsonl"
bun --no-env-file services/bench/accuracy.ts < "$work/evidence.jsonl"
```

Three single-threaded runs of 100 warmed inferences each on the same white JPEG measured 18.44, 18.53 and 18.11 ms per inference for the reference and 17.57, 17.89 and 17.53 ms for the candidate. These timings exclude decoding. Model size fell from 13,137,569 to 12,301,713 bytes. One repeated fixture cannot establish accuracy. The gate rejected the single unique sample. Keep the production model pinned until at least 100 distinct reviewed examples per class pass, including the safety threshold checks.
