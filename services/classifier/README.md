# SwiftFormer XS media classifier

An independent CPU inference service for OwenElliott/image-safety-classifier-xs. The service returns SFW, NSFW and NSFL probabilities. The media worker interprets these scores for unlabelled external-image safety; the service does not assign recommendation topics, detect AI provenance or make deletion decisions.

The ONNX artifact is pinned to revision 54f4560bd9c5ee92d45dc30418a8f8680e80de6d and SHA-256 8c28c49d9075f3ad15ebdc2961f02d5b3f99be944815b848b49c9f0e6f3fb689. Its graph already includes normalization and softmax. Input preparation rotates image orientation, decodes RGB, stretches to 224×224 with bilinear interpolation and supplies NCHW float32 pixels in the 0–255 range. Input decoding accepts single-frame JPEG, PNG and WebP up to 4 MiB and 16 million pixels with a maximum side of 8192 pixels. An image or thumbnail assessment does not establish safety of an entire video.

## API

Measured on the production 2-vCPU / 16 GB worker: approximately 12 images/s, 74 ms median and 109 ms p95 within-VPS HTTP latency at concurrency one; approximately 95 MiB RAM under load. Two inference threads with 1.5 CPUs did not improve throughput. Public uploads from the development machine had a warm median of 477 ms for a 49 KB JPEG and 872 ms for a 357 KB PNG. Those public measurements used the two-thread profile. These short measurements do not establish classification accuracy or sustained daily capacity.

All v1 endpoints require `Authorization: Bearer <CLASSIFIER_API_TOKEN>`. Image URLs and JSON payloads are unsupported. Clients download permitted images before sending bytes; the server has no arbitrary-URL fetch endpoint.

- `GET /health` and `GET /ready`: minimal public readiness, available after the verified model loads.
- `GET /v1/model`: artifact identity, preprocessing version, thread settings, counters and queue state.
- `POST /v1/classify`: binary image request, returning probabilities, the highest-scoring label, model identity and decode/inference/queue/total timing in milliseconds.

```sh
curl --fail-with-body "$CLASSIFIER_BASE_URL/v1/classify" \
  -H "Authorization: Bearer $CLASSIFIER_API_TOKEN" \
  -H "Content-Type: image/jpeg" \
  --data-binary @image.jpg
```

One ONNX session drains queued requests into bounded batches without waiting for additional arrivals. The default is one image per batch and eight waiting requests. Full capacity returns 429 with Retry-After: 1; request cancellation/deadline returns 408, unsupported media type 415, invalid decoded media 422 and oversize uploads 413. There is no result cache, so repeated-image benchmarks execute the model each time.

## Configuration

The Rust service emits JSON summaries every 30 seconds while active. It can also send aggregate counts and mean duration over OTLP/HTTP. Set OTEL_EXPORTER_OTLP_ENDPOINT to the private collector base, OPENOBSERVE_USER, OPENOBSERVE_PASSWORD and OPENOBSERVE_LOG_STREAM. OTEL_EXPORTER_OTLP_LOGS_ENDPOINT overrides the destination. No image bytes, user data or authorization headers appear in summaries.

| Variable | Default | Meaning |
| --- | --- | --- |
| CLASSIFIER_API_TOKEN | Required | At least 32 characters; generated separately from protocol credentials |
| PORT | 3014 | HTTP listener |
| CLASSIFIER_THREADS | 1 | ONNX intra-operation threads, maximum two |
| CLASSIFIER_MAX_BATCH | 1 | Maximum images per inference, from 1 to 4. Startup warms the largest permitted batch. |
| CLASSIFIER_QUEUE_LIMIT | 8 | Maximum waiting requests, maximum 16 |
| CLASSIFIER_REQUEST_TIMEOUT_MS | 15000 | Total admitted request deadline, maximum 30000 |
| CLASSIFIER_MODEL_PATH | model.onnx | Read-only pinned model file |

## Build and verification

The Rust binary uses Axum, a single warmed ONNX Runtime CPU session and a reusable input tensor. The pinned native library comes from the ONNX Runtime Node distribution. Bun is used only for local tooling. The production container has no JavaScript runtime.

Run these commands from the repository root.

```sh
bun run --cwd services/classifier model:download
bun run test:rust
bun run check
bun run check-types
docker build -f services/classifier/Dockerfile --target classifier -t asm-classifier .
```

Configure the classifier token before starting the service. The process defaults to loopback outside containers. Use a private network and TLS between hosts. Compare safety decisions with a labeled validation set before promoting a new preprocessing implementation. The sample fixtures establish API compatibility only.

The model card declares MIT licensing; its base SwiftFormer configuration declares Apache-2.0. See the pinned upstream model card and base architecture license for notices. Author-reported accuracy is not production acceptance evidence, and gore data is underrepresented in the published training dataset.

Sources: [model card](https://huggingface.co/OwenElliott/image-safety-classifier-xs), [pinned metadata](https://huggingface.co/api/models/OwenElliott/image-safety-classifier-xs/revision/54f4560bd9c5ee92d45dc30418a8f8680e80de6d) and [SwiftFormer](https://github.com/Amshaker/SwiftFormer).

## Promotion evidence

Deploy classifier replicas first, then the scheduler, media and web. The authenticated internal `POST /v1/promotion/batch` route uses the existing classifier credentials. Media points `MEDIA_CLASSIFIER_URL` at the scheduler with the scheduler classifier token in `MEDIA_CLASSIFIER_API_TOKEN`, or at a private classifier with its matching token. Keep the existing proxy prefix and allow this POST route only on the private network. No new public route, token, model or service is required. Enable `MEDIA_CLASSIFY_ENABLED=1` for ingestion and `MEDIA_BACKFILL_ENABLED=1` for the 93-day public-post sweep. The Rust text checks do not call CLEF or change either CLEF opt-in.

Version 1 accepts at most 32 entries and 128 KiB of JSON. Send a request-local, zero-based key, normalized public text, a redacted title from a verified destination and the commentary guard. The response covers every key exactly once. A service offer and a custom commercial solution can suppress eligible feed entries subject to editorial safeguards. A merchant preview alone is observation only. Inspect the route-specific HTTP counters and media promotion spans. The single text admission slot operates separately from the image queue. Failed requests leave any existing decision intact.

Run the existing service smoke suite through the scheduler to check authentication, evidence and image safety together. During rollback revert web and media before the scheduler and classifiers. The previous campaign feedback keys are separate from the new versioned decision keys, so do not flush Redis.
