"use client";
import { mergeMastodonExclusions } from "@asm/protocols/discovery";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useEffect } from "react";

import { useFeedEvents } from "@/hooks/feed/use-feed-events";
import { isExternalViewerQuery } from "@/lib/protocols/external-cache";
import { useFeedSourceStore } from "@/store/feed-source-store";

export function MastodonSync({ viewer }: { viewer: string }) {
  const last = useRef(0);
  const client = useQueryClient();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  useFeedEvents(true, (change) => {
    if (
      change.source !== "external-state" ||
      !change.revision ||
      change.revision <= last.current
    ) {
      return;
    }
    last.current = change.revision;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    void (async () => {
      try {
        const response = await fetch("/api/protocols/bluesky/feedback", {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(8000),
          ]),
          cache: "no-store",
        });
        if (!response.ok) {
          return;
        }
        const data: unknown = await response.json();
        if (!controller.signal.aborted) {
          useFeedSourceStore.setState(({ excluded }) => ({
            excluded: {
              ...excluded,
              [viewer]: mergeMastodonExclusions(viewer, excluded[viewer], data),
            },
          }));
        }
      } catch {
        // Keep existing mutes when a preference read is interrupted.
      }
    })();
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
  });
  return null;
}
