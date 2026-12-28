import type {
  LemmyCommentPreview,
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

export function useLemmyViewer() {
  const { isPending, user } = useSessionContext();
  const network = useNetworkSettings();
  const explicit = Boolean(
    user && network.ready && network.settings.preferences.showExplicitContent
  );
  const scope = `lemmy:${network.viewer}:${network.scope}:${explicit}`;
  return { scope, isPending, user, explicit };
}

export function useLemmy(request: LemmyRequest, enabled = true) {
  const viewer = useLemmyViewer();
  return useScopedLemmy(viewer, request, enabled);
}

export function useScopedLemmy(
  { scope, user, isPending, explicit }: ReturnType<typeof useLemmyViewer>,
  request: LemmyRequest,
  enabled = true
) {
  const path = lemmyPath(request);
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
          reply as
            | LemmyDirectory
            | LemmyFeed
            | LemmyDiscussion
            | LemmyCommentPreview,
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
    enabled && !isPending,
    30_000,
    request.kind === "directory" ? 300_000 : 0
  );
  return {
    ...result,
    scope,
    loading: result.loading || (enabled && isPending),
  };
}
