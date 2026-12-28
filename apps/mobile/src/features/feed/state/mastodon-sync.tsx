import { useEffect } from "react";

import { useNetworkSettings } from "@/features/network/state/use-network-settings";

import { subscribeFeedEvents } from "../lib/feed-events";
import { useExternalFollowRevision } from "./use-external-follow";

export function MastodonSync() {
  const { locale, ready, viewer } = useNetworkSettings();
  useEffect(() => {
    if (ready && viewer !== "guest") {
      return subscribeFeedEvents(viewer, locale, (change) => {
        if (change.source === "external-state" && change.revision) {
          useExternalFollowRevision.getState().sync(viewer, change.revision);
        }
      });
    }
  }, [locale, ready, viewer]);
  return null;
}
