import { debugLog } from "@asm/config/debug";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import { applyViewCountsToCaches } from "@/lib/posts/cache-sync";

const FLUSH_DELAY_MS = 800;
const MAX_BATCH = 100;

// Keep request ownership when a tab changes accounts before a flush or retry.
function createViewBatch(queryClient: QueryClient, viewerId: string) {
  const pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const send = async (postIds: string[], retry = true) => {
    let delay = 1500;
    try {
      const response = await fetch("/api/views/batch", {
        body: JSON.stringify({ postIds, viewerId }),
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        method: "POST",
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) {
        const body = (await response.json()) as {
          results?: Record<string, number>;
        };
        if (body.results) {
          applyViewCountsToCaches(queryClient, body.results);
        }
        return;
      }
      if (
        response.status < 500 &&
        response.status !== 429 &&
        response.status !== 408
      ) {
        return;
      }
      const after = Number(response.headers.get("retry-after"));
      if (Number.isFinite(after) && after > 0) {
        delay = Math.min(60_000, after * 1000);
      }
    } catch (error) {
      debugLog.views("Failed to batch increment views:", error);
    }
    // A failed response may already have committed. The server deduplicates
    // before writing, so one bounded retry is safe even in that case.
    if (retry) {
      setTimeout(() => {
        void send(postIds, false);
      }, delay);
    }
  };
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    window.removeEventListener("pagehide", flush);
    if (pending.size) {
      const ids = [...pending];
      pending.clear();
      void send(ids);
    }
  };
  return (id: string) => {
    pending.add(id);
    if (pending.size >= MAX_BATCH) {
      flush();
    } else if (!timer) {
      timer = setTimeout(flush, FLUSH_DELAY_MS);
      window.addEventListener("pagehide", flush);
    }
  };
}

const batches = new WeakMap<
  QueryClient,
  { viewerId: string; mark: (id: string) => void }
>();

export function useIncrementViewMutation(viewerId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (postId: string) => {
      let batch = batches.get(queryClient);
      if (batch?.viewerId !== viewerId) {
        batch = { viewerId, mark: createViewBatch(queryClient, viewerId) };
        batches.set(queryClient, batch);
      }
      batch.mark(postId);
      return Promise.resolve({ postId, queued: true });
    },
    retry: false,
  });
}
