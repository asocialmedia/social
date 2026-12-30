const resets = new Set<() => void>();
export function registerViewerCache(clear: () => void) {
  resets.add(clear);
}
export function resetViewerCaches() {
  for (const reset of resets) {
    try {
      reset();
    } catch {
      // Continue clearing independent caches.
    }
  }
}
export function isViewerSnapshot(name: string) {
  return /^asm-(?:feedback-(?:signed|native)-v1|pending-views-v1|feed-cache-v1|scheduled-feed-head-v1|viewed-home-v1-[\w-]+|messages-ciphertext-v1-[\w-]+|post-details-v1|popup-profiles-v2|explore-v1|hackernews-v1)\.json$/.test(
    name
  );
}
