import { queryOptions, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { fetchConversationList } from "./client";

function conversationListKey(userId: string | undefined) {
  return ["message-conversations", userId] as const;
}

export function conversationListQuery(userId: string | undefined) {
  return queryOptions({
    enabled: Boolean(userId),
    queryFn: () => fetchConversationList(),
    queryKey: conversationListKey(userId),
    staleTime: 30_000,
  });
}

export function useRefreshConversationList(userId: string | undefined) {
  const queryClient = useQueryClient();
  return useCallback(() => {
    if (userId) {
      void refreshConversationList(queryClient, userId);
    }
  }, [queryClient, userId]);
}

// Activity, send acknowledgement and read receipts all refresh the same inbox.
// Scope work to the actual query so removal or account changes retire its queue.
const inboxRefreshes = new WeakMap<
  object,
  { pending: boolean; done: Promise<void> }
>();

export function refreshConversationList(client: QueryClient, userId: string) {
  const filter = { queryKey: conversationListKey(userId), exact: true };
  const cache = client.getQueryCache();
  const inbox = cache.find(filter);
  if (!inbox) {
    return Promise.resolve();
  }
  const active = inboxRefreshes.get(inbox);
  if (active) {
    active.pending = true;
    return active.done;
  }
  const refresh = { pending: true, done: Promise.resolve() };
  inboxRefreshes.set(inbox, refresh);
  const run = async () => {
    await Promise.resolve();
    try {
      while (refresh.pending && cache.find(filter) === inbox) {
        // Joining a poll already underway needs a trailing refresh as well.
        refresh.pending =
          inbox.isActive() && inbox.state.fetchStatus === "fetching";
        // oxlint-disable-next-line no-await-in-loop -- serialize requests until the last event is covered
        await client.invalidateQueries(filter, { cancelRefetch: false });
      }
    } finally {
      inboxRefreshes.delete(inbox);
    }
  };
  refresh.done = run();
  return refresh.done;
}
