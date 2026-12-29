// Retry only a failed context read. A successful empty response is authoritative.
export async function readThreadWithFallback<Post, Reply>(
  signal: AbortSignal,
  thread: (signal: AbortSignal) => Promise<{
    post: Post | null;
    replies: Reply[];
    partial?: boolean;
  }>,
  lookup: (signal: AbortSignal) => Promise<Post | null>,
  retryable: (error: unknown) => boolean
) {
  signal.throwIfAborted();
  const context = AbortSignal.any([signal, AbortSignal.timeout(4500)]);
  try {
    return await thread(context);
  } catch (error) {
    signal.throwIfAborted();
    if (!context.aborted && !retryable(error)) {
      throw error;
    }
    const remaining = AbortSignal.any([signal, AbortSignal.timeout(2500)]);
    const post = await lookup(remaining);
    return { post, replies: [], partial: true };
  }
}
