// Fill the reel from both networks without moving clips the viewer has already loaded.
export function mergeGustPosts<T extends { id: string }>(
  previous: readonly { id: string }[],
  native: readonly T[],
  external: readonly T[],
  sourcesPending = false
): T[] {
  const candidates: T[] = [];
  const count = Math.max(native.length, external.length);
  for (let index = 0; index < count; index += 1) {
    if (native[index]) {
      candidates.push(native[index]);
    }
    if (external[index]) {
      candidates.push(external[index]);
    }
  }
  const current = new Map(candidates.map((post) => [post.id, post]));
  const retained = previous.flatMap((post) => {
    const updated = current.get(post.id);
    current.delete(post.id);
    return updated ? [updated] : [];
  });
  if (sourcesPending) {
    return retained.length ? retained : candidates.slice(0, 1);
  }
  return [...retained, ...current.values()];
}
