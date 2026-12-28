import { guardedProtocolImage } from "@/lib/protocols/guarded-protocol-image";
import { validLemmyMedia } from "@/lib/protocols/lemmy-source";
import { viewerLemmySource } from "@/lib/protocols/lemmy-viewer";

const headers = {
  "cache-control": "private, no-store",
  "cross-origin-resource-policy": "same-origin",
  "x-content-type-options": "nosniff",
};
const unavailable = () => new Response(null, { headers, status: 404 });

let active = 0;
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  if (active >= 16 || !validLemmyMedia(params)) {
    return unavailable();
  }
  active += 1;
  try {
    const source = await viewerLemmySource();
    const context = {
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]),
    };
    const asset = await source.resolveMedia(params, context);
    if (!asset) {
      return unavailable();
    }
    const bytes = await guardedProtocolImage(
      "lemmy",
      asset.url,
      asset.slot === "banner",
      asset.slot === "icon" ? undefined : asset.text
    );
    if (
      !bytes ||
      context.signal.aborted ||
      !(await source.resolveMedia(params, context))
    ) {
      return unavailable();
    }
    return new Response(new Uint8Array(bytes), {
      headers: { ...headers, "content-type": "image/jpeg" },
    });
  } catch {
    return unavailable();
  } finally {
    active -= 1;
  }
}
