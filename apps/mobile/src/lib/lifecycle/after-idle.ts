// Defers non-critical launch work past first paint. InteractionManager is
// deprecated in RN 0.86 (it warns on every launch), so this uses
// requestIdleCallback with a setTimeout fallback instead.
export function runAfterIdle(work: () => void): () => void {
  const idle = (
    globalThis as unknown as {
      cancelIdleCallback?: (handle: number) => void;
      requestIdleCallback?: (callback: () => void) => number;
    }
  ).requestIdleCallback;
  if (typeof idle === "function") {
    const handle = idle(work);
    return () => {
      (
        globalThis as unknown as {
          cancelIdleCallback?: (handle: number) => void;
        }
      ).cancelIdleCallback?.(handle);
    };
  }
  const timer = setTimeout(work, 0);
  return () => clearTimeout(timer);
}
