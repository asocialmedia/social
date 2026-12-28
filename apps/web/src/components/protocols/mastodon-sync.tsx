"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";

import { useFeedEvents } from "@/hooks/feed/use-feed-events";
import { isExternalViewerQuery } from "@/lib/protocols/external-cache";

export function MastodonSync({ viewer }: { viewer: string }) {
  const last = useRef(0);
  const client = useQueryClient();
  useFeedEvents(true, (change) => {
    if (
      change.source !== "external-state" ||
      !change.revision ||
      change.revision <= last.current
    ) {
      return;
    }
    last.current = change.revision;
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
