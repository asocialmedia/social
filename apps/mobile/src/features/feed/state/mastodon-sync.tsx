import { mergeMastodonExclusions } from "@asm/protocols/discovery";
import { useEffect } from "react";

import { authClient } from "@/features/auth/lib/auth-client";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { withAuthHeaders } from "@/lib/network/auth-headers";

import { subscribeFeedEvents } from "../lib/feed-events";
import { useFeedSourceStore } from "./feed-source-store";
import { useExternalFollowRevision } from "./use-external-follow";

export function MastodonSync() {
  const { locale, ready, viewer } = useNetworkSettings();
  useEffect(() => {
    if (ready && viewer !== "guest") {
      let pending: AbortController | undefined;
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
              const cookie = await authClient.getCookie();
              const response = await fetch(
                `${getApiBaseUrl()}/api/protocols/bluesky/feedback`,
                {
                  headers: withAuthHeaders(
                    { "x-asm-client": "mobile" },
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
        stop();
      };
    }
  }, [locale, ready, viewer]);
  return null;
}
