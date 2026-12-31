import { BoundedReadQueue } from "@asm/protocols/discovery";

import { getWebLogger } from "@/lib/otel";
import { protocolThumbnail } from "@/lib/protocols/guarded-protocol-image";
import { validLemmyMedia } from "@/lib/protocols/lemmy-source";
import { viewerLemmySource } from "@/lib/protocols/lemmy-viewer";

const headers = {
  "cache-control": "private, no-store",
  "cross-origin-resource-policy": "same-origin",
  "x-content-type-options": "nosniff",
};
const unavailable = () => new Response(null, { headers, status: 404 });
const retryable = () =>
  new Response(null, {
    headers: { ...headers, "retry-after": "5" },
    status: 503,
  });
const retryableReasons = new Set([
  "capacity",
  "classification_pending",
  "decode_timeout",
  "download_budget",
  "origin_budget",
  "writer_pending",
]);

// A single visible directory can request several dozen icons and banners.
// Queue before loading viewer settings so a scroll burst cannot exhaust the pool.
const images = new BoundedReadQueue({
  concurrency: 12,
  maxQueued: 48,
  maxWaitMs: 6000,
});

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  if (!validLemmyMedia(params)) {
    return unavailable();
  }
  const started = performance.now();
  const context = {
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(16_000)]),
  };
  let stage = "queue";
  let reason: string | undefined;
  try {
    return await images.run(async () => {
      stage = "resolve";
      const source = await viewerLemmySource();
      const asset = await source.resolveMedia(params, context);
      if (!asset || context.signal.aborted) {
        return unavailable();
      }
      stage = "thumbnail";
      const thumbnail = await protocolThumbnail(
        "lemmy",
        asset.url,
        asset.slot === "banner",
        asset.slot === "icon" ? undefined : asset.text
      );
      const { bytes } = thumbnail;
      if (!bytes || context.signal.aborted) {
        ({ reason } = thumbnail);
        return retryableReasons.has(reason) ? retryable() : unavailable();
      }
      stage = "revalidate";
      if (!(await source.resolveMedia(params, context))) {
        return unavailable();
      }
      stage = "served";
      return new Response(new Uint8Array(bytes), {
        headers: { ...headers, "content-type": "image/jpeg" },
      });
    }, context.signal);
  } catch {
    return retryable();
  } finally {
    const logger = getWebLogger();
    const fields = {
      event: "lemmy.media",
      stage,
      reason,
      slot: params.get("slot"),
      durationMs: Math.round(performance.now() - started),
      aborted: context.signal.aborted,
      ...images.stats,
    };
    if (stage === "served" || request.signal.aborted) {
      logger?.debug(fields, "Lemmy image request completed");
    } else {
      logger?.warn(fields, "Lemmy image unavailable");
    }
  }
}
