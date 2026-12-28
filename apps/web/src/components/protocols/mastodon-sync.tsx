"use client";
import {
  createMastodonSync,
  mastodonPostId,
  externalStateSchema,
  mergeMastodonExclusions,
} from "@asm/protocols/discovery";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useEffect } from "react";
import { z } from "zod";

import { useFeedEvents } from "@/hooks/feed/use-feed-events";
import { isExternalViewerQuery } from "@/lib/protocols/external-cache";
import { useFeedSourceStore } from "@/store/feed-source-store";

export function MastodonSync({ viewer }: { viewer: string }) {
  const client = useQueryClient();
  const sync = useMemo(
    () =>
      createMastodonSync(async (signal) => {
        const ids = client
          .getQueryCache()
          .findAll({
            queryKey: ["external-interaction", viewer],
            predicate: (query) => query.getObserversCount() > 0,
          })
          .flatMap((query) => {
            const id = mastodonPostId.safeParse(query.queryKey[2]).data;
            return id ? [id] : [];
          })
          .slice(-20);
        const response = await fetch("/api/protocols/bluesky/feedback", {
          signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
          cache: "no-store",
          headers: ids.length
            ? { "x-asm-active-objects": ids.join(",") }
            : undefined,
        });
        if (!response.ok) {
          throw new Error("Feedback unavailable");
        }
        const data: unknown = await response.json();
        if (signal.aborted) {
          return;
        }
        const parsed = z
          .object({
            viewer: z.literal(viewer),
            states: z.record(mastodonPostId, externalStateSchema),
          })
          .safeParse(data);
        if (ids.length && !parsed.success) {
          throw new Error("Invalid mounted post states");
        }
        if (parsed.success) {
          for (const id of ids) {
            const state = parsed.data.states[id];
            if (
              state &&
              !client.getQueryData(["external-interaction-pending", viewer, id])
            ) {
              client.setQueryData(["external-interaction", viewer, id], state);
            }
          }
        }
        useFeedSourceStore.setState(({ excluded }) => ({
          excluded: {
            ...excluded,
            [viewer]: mergeMastodonExclusions(viewer, excluded[viewer], data),
          },
        }));
        void client.invalidateQueries({
          predicate: ({ queryKey: key }) => {
            if (isExternalViewerQuery(key, viewer)) {
              return true;
            }
            switch (key[0]) {
              case "external-discussion":
              case "external-responses": {
                return key[2] === viewer;
              }
              case "external-follow":
              case "external-follows":
              case "explore-people":
              case "discovery-suggestions": {
                return key[1] === viewer;
              }
              default: {
                return false;
              }
            }
          },
        });
      }),
    [client, viewer]
  );
  useEffect(() => sync.cancel, [sync]);
  useFeedEvents(true, (change) => {
    if (change.source === "external-state" && change.revision) {
      sync.receive(change.revision);
    }
  });
  return null;
}
