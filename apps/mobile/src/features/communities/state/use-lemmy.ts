import type {
  LemmyDirectory,
  LemmyDiscussion,
  LemmyFeed,
} from "@asm/protocols/contracts";

import { useSessionContext } from "@/features/auth/state/session";
import {
  NetworkRequestError,
  networkRequest,
} from "@/features/network/lib/network-api";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { useProtocolResource } from "@/features/network/state/use-protocol-resource";

import { lemmyPath, visibleLemmy } from "../lib/lemmy";
import type { LemmyRequest } from "../lib/lemmy";

export function useLemmy(request: LemmyRequest, enabled = true) {
  const { isPending, user } = useSessionContext();
  const network = useNetworkSettings();
  const explicit = Boolean(
    user && network.ready && network.settings.preferences.showExplicitContent
  );
  const path = lemmyPath(request);
  const scope = `lemmy:${network.viewer}:${network.scope}:${explicit}`;
  const result = useProtocolResource(
    `${scope}:${path}`,
    async (signal) => {
      try {
        const reply = await networkRequest(
          path,
          { signal },
          user ? undefined : ""
        );
        return visibleLemmy(
          reply as LemmyDirectory | LemmyFeed | LemmyDiscussion,
          explicit
        );
      } catch (error) {
        if (
          error instanceof NetworkRequestError &&
          [400, 404].includes(error.status)
        ) {
          return null;
        }
        throw error;
      }
    },
    enabled && !isPending
  );
  return {
    ...result,
    scope,
    loading: result.loading || (enabled && isPending),
  };
}
