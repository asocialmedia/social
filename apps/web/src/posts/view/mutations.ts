import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { applyViewCountsToCaches } from "@/lib/posts/cache-sync";

import { createViewOutbox } from "./outbox";

const batches = new WeakMap<
  QueryClient,
  { viewerId: string; outbox: ReturnType<typeof createViewOutbox> }
>();

function batchFor(queryClient: QueryClient, viewerId: string) {
  let batch = batches.get(queryClient);
  if (batch?.viewerId !== viewerId) {
    batch?.outbox.stop();
    batch = {
      viewerId,
      outbox: createViewOutbox(viewerId, (counts) =>
        applyViewCountsToCaches(queryClient, counts)
      ),
    };
    batches.set(queryClient, batch);
  }
  return batch.outbox;
}

export function useIncrementViewMutation(viewerId: string) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (viewerId) {
      batchFor(queryClient, viewerId);
    }
  }, [queryClient, viewerId]);
  return useMutation({
    mutationFn: (postId: string) => {
      const batch = batches.get(queryClient);
      if (batch?.viewerId === viewerId) {
        batch.outbox.mark(postId);
      }
      return Promise.resolve({ postId, queued: true });
    },
    retry: false,
  });
}
