"use client";

import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import { useQueryClient } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import type { ReactNode } from "react";
import { useEffect, useMemo } from "react";

import { refreshExpiredFeeds } from "@/lib/posts/feed-wake-refresh";
import {
  FEED_SNAPSHOT_AGE,
  restoreFeedSnapshot,
  serializeFeedSnapshot,
  shouldPersistFeed,
} from "@/lib/posts/persisted-feeds";

function feedStorage(viewer: string) {
  try {
    if (typeof window === "undefined") {
      return;
    }
    return viewer === "guest" ? window.sessionStorage : window.localStorage;
  } catch {
    // Storage may be disabled by the browser's privacy settings.
  }
}

export function FeedCacheProvider({
  children,
  viewer,
  sessionStart,
}: {
  children: ReactNode;
  viewer: string;
  sessionStart: string;
}) {
  const client = useQueryClient();
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void refreshExpiredFeeds(client);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    const interval = window.setInterval(onVisible, 60_000);
    void refreshExpiredFeeds(client);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.clearInterval(interval);
    };
  }, [client]);
  const persistOptions = useMemo(() => {
    const storage = feedStorage(viewer);
    const persister = createSyncStoragePersister({
      deserialize: (text) => restoreFeedSnapshot(text, viewer),
      key: `asm:feeds:v2:${viewer}`,
      retry: ({ persistedClient }) => {
        const queries = persistedClient.clientState.queries.slice(0, -1);
        return queries.length
          ? {
              ...persistedClient,
              clientState: { ...persistedClient.clientState, queries },
            }
          : undefined;
      },
      serialize: serializeFeedSnapshot,
      storage,
      throttleTime: 1000,
    });
    return {
      buster: `web-feeds-v5:${sessionStart}`,
      dehydrateOptions: {
        shouldDehydrateMutation: () => false,
        shouldDehydrateQuery: (
          query: Parameters<typeof shouldPersistFeed>[0]
        ) => shouldPersistFeed(query, viewer),
      },
      maxAge: FEED_SNAPSHOT_AGE,
      persister,
    };
  }, [viewer, sessionStart]);

  return (
    <PersistQueryClientProvider client={client} persistOptions={persistOptions}>
      {children}
    </PersistQueryClientProvider>
  );
}
