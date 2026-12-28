import { mergeMastodonExclusions } from "@asm/protocols/discovery";
import { useEffect } from "react";

import { authClient } from "@/features/auth/lib/auth-client";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { invalidateProtocolResources } from "@/features/network/state/use-protocol-resource";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { withAuthHeaders } from "@/lib/network/auth-headers";

import { subscribeFeedEvents } from "../lib/feed-events";
import { restoredMastodonVisibility } from "./effective-exclusions";
import { useFeedSourceStore } from "./feed-source-store";
import { useExternalFollowRevision } from "./use-external-follow";
import {
  mountedMastodonPosts,
  applyMastodonStates,
} from "./use-external-interactions";

export function MastodonSync() {
  const { locale, ready, viewer } = useNetworkSettings();
  useEffect(() => {
    if (ready && viewer !== "guest") {
      let pending: AbortController | undefined;
      // The server may have omitted the hidden object entirely on a cold open.
      const watchVisibility = useFeedSourceStore.subscribe((next, previous) => {
        if (
          restoredMastodonVisibility(
            previous.excluded[viewer],
            next.excluded[viewer]
          )
        ) {
          invalidateProtocolResources(`mastodon-author-feed:${viewer}:`);
          invalidateProtocolResources(`mastodon-parent:${viewer}:`);
        }
      });
      const stop = subscribeFeedEvents(viewer, locale, (change) => {
        if (change.source === "external-state" && change.revision) {
          const state = useExternalFollowRevision.getState();
          if (change.revision <= (state.remote[viewer] ?? 0)) {
            return;
          }
          state.sync(viewer, change.revision);
          pending?.abort();
          const controller = new AbortController();
          pending = controller;
          void (async () => {
            try {
              const ids = mountedMastodonPosts(viewer);
              const cookie = await authClient.getCookie();
              const response = await fetch(
                `${getApiBaseUrl()}/api/protocols/bluesky/feedback`,
                {
                  headers: withAuthHeaders(
                    {
                      "x-asm-client": "mobile",
                      ...(ids.length
                        ? { "x-asm-active-objects": ids.join(",") }
                        : {}),
                    },
                    cookie
                  ),
                  signal: AbortSignal.any([
                    controller.signal,
                    AbortSignal.timeout(8000),
                  ]),
                }
              );
              if (!response.ok) {
                return;
              }
              const data: unknown = await response.json();
              if (!controller.signal.aborted) {
                applyMastodonStates(viewer, ids, data);
                useFeedSourceStore.setState(({ excluded }) => ({
                  excluded: {
                    ...excluded,
                    [viewer]: mergeMastodonExclusions(
                      viewer,
                      excluded[viewer],
                      data
                    ),
                  },
                }));
              }
            } catch {
              // Keep existing mutes when a preference read is interrupted.
            }
          })();
        }
      });
      return () => {
        pending?.abort();
        watchVisibility();
        stop();
      };
    }
  }, [locale, ready, viewer]);
  return null;
}
