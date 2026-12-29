"use client";

import { createFeedReadScheduler } from "@asm/protocols/discovery";
import type { NetworkSettings } from "@asm/protocols/discovery";
import { freshWorldStories } from "@asm/ui/lib/world-stories";
import type { WorldPage } from "@asm/ui/lib/world-stories";
import { useQueryClient } from "@tanstack/react-query";
import type { InfiniteData, QueryKey } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useFeedEvents } from "@/hooks/feed/use-feed-events";
import kyInstance from "@/lib/ky";

export function useWorldUpdates(
  enabled: boolean,
  viewer: string,
  queryKey: QueryKey,
  params: string
) {
  const client = useQueryClient();
  const scope = JSON.stringify(queryKey);
  const [pending, setPending] = useState<{
    scope: string;
    page: WorldPage;
    first: WorldPage;
  } | null>(null);
  const schedule = useRef<(() => void) | null>(null);
  const key = useMemo(() => JSON.parse(scope) as QueryKey, [scope]);
  const read = useCallback(
    async (signal?: AbortSignal, refresh = false) => {
      if (document.visibilityState === "hidden") {
        return;
      }
      const before = client.getQueryData<InfiniteData<WorldPage>>(key);
      const first = before?.pages[0];
      if (!first || client.isFetching({ queryKey: key, exact: true })) {
        return;
      }
      const page = await kyInstance
        .get(`/api/world/page?${params}&live=1`, { signal, retry: 0 })
        .json<WorldPage>();
      if (
        signal?.aborted ||
        client.getQueryData<InfiniteData<WorldPage>>(key)?.pages[0] !== first
      ) {
        return;
      }
      if (refresh || !first.stories.length) {
        setPending(null);
        client.setQueryData(key, { pages: [page], pageParams: [""] });
        return;
      }
      setPending({ scope, page, first });
    },
    [client, key, params, scope]
  );
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const controller = new AbortController();
    const browse = key[0] === "world-feed";
    const scheduler = createFeedReadScheduler(
      () => read(controller.signal),
      1200 + Math.random() * 1800,
      browse ? 90_000 : undefined
    );
    const updated = client.getQueryState(key)?.dataUpdatedAt;
    if (browse && updated && Date.now() - updated > 15_000) {
      scheduler.schedule();
    }
    schedule.current = scheduler.schedule;
    return () => {
      controller.abort();
      scheduler.stop();
      schedule.current = null;
    };
  }, [enabled, read, key, client]);
  useFeedEvents(enabled, (change) => {
    if (change.source === "network" && viewer) {
      const query = ["network-settings", viewer];
      const settings = client.getQueryData<NetworkSettings>(query);
      if (change.revision !== settings?.revision) {
        void client.invalidateQueries({ queryKey: query, exact: true });
      }
      return;
    }
    const updated = client.getQueryState(key)?.dataUpdatedAt ?? 0;
    if (
      change.source === "world" ||
      (change.source === "connected" && Date.now() - updated > 15_000)
    ) {
      schedule.current?.();
    }
  });
  const current = client.getQueryData<InfiniteData<WorldPage>>(key);
  const candidate =
    enabled && pending?.scope === scope && pending.first === current?.pages[0]
      ? pending.page
      : null;
  const fresh = useMemo(
    () =>
      candidate && current
        ? freshWorldStories(
            current.pages.flatMap((page) => page.stories),
            candidate.stories
          )
        : [],
    [candidate, current]
  );
  const accept = useCallback(() => {
    if (!candidate || !fresh.length) {
      return;
    }
    void client.cancelQueries({ queryKey: key, exact: true });
    client.setQueryData(key, { pages: [candidate], pageParams: [""] });
    setPending(null);
  }, [candidate, client, key, fresh.length]);
  const refresh = useCallback(
    (signal: AbortSignal) => read(signal, true),
    [read]
  );
  return { fresh, accept, refresh };
}
