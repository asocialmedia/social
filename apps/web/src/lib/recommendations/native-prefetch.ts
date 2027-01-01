// A warm head must not advance the viewer's served history before a visit.
// Ordinary refresh, pagination and detail requests retain delivery semantics.
export function nativePrefetch(query: URLSearchParams) {
  return (
    query.get("prefetch") === "1" &&
    !query.has("cursor") &&
    !query.has("initialId") &&
    query.get("refresh") !== "1"
  );
}

// The surface is carried by the server-signed, viewer-bound observation.
// Unmarked ASM impressions keep their existing feedback behavior.
export function warmImpressionSurface(receipt: {
  source: string;
  historySurface?: string;
}) {
  return receipt.source === "asm" &&
    receipt.historySurface &&
    /^(?:home|explore):(?:post|gust):(?:personalized|trending|latest)$/u.test(
      receipt.historySurface
    )
    ? receipt.historySurface
    : null;
}
