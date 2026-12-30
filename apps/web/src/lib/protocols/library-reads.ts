// A timeout says nothing about withdrawal. Only successful lookups may
// invalidate a previously retained source, including a verified absence.
export async function readLibraryStatuses<Post>(
  uris: string[],
  signal: AbortSignal,
  read: (uri: string, signal: AbortSignal) => Promise<Post | null>
) {
  const results = new Map<string, Post | null>();
  const pending = new Set(uris).values();
  const budget = AbortSignal.any([signal, AbortSignal.timeout(4500)]);
  async function worker() {
    while (!budget.aborted) {
      const next = pending.next();
      if (next.done) {
        return;
      }
      try {
        // oxlint-disable-next-line no-await-in-loop -- Each worker owns one bounded slot.
        const post = await read(next.value, budget);
        results.set(next.value, post);
      } catch {
        signal.throwIfAborted();
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, uris.length) }, worker));
  signal.throwIfAborted();
  return results;
}
