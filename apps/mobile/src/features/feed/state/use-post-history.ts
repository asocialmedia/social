import { networkPostAllowed } from "@asm/protocols/discovery";
import { useIsFocused } from "expo-router";
import { useEffect, useMemo } from "react";
import { AppState } from "react-native";
import { z } from "zod";

import { networkRequest } from "@/features/network/lib/network-api";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { useProtocolResource } from "@/features/network/state/use-protocol-resource";

import { normalizePostsData } from "../lib/feed-types";
import type { FeedPost } from "../lib/feed-types";

const historySchema = z.object({
  posts: z.array(
    z.custom<FeedPost>((value) =>
      Boolean(
        value &&
        typeof value === "object" &&
        "id" in value &&
        typeof value.id === "string"
      )
    )
  ),
});

export function usePostHistory() {
  const focused = useIsFocused();
  const network = useNetworkSettings();
  const query = useProtocolResource(
    `post-history:${network.viewer}:${network.scope}`,
    async (signal) =>
      historySchema.parse(
        await networkRequest("/api/posts/history", { signal })
      ),
    focused && network.viewer !== "guest" && network.ready
  );
  const posts = useMemo(
    () =>
      normalizePostsData(query.data?.posts ?? []).filter((post) =>
        networkPostAllowed(
          post,
          network.settings.preferences,
          network.settings.topicScope
        )
      ),
    [query.data, network.settings.preferences, network.settings.topicScope]
  );
  // Web's history card refetches every 30s; the route mirrors that while a
  // signed-in viewer has it open.
  const refetchHistory = query.refetch;
  useEffect(() => {
    if (!focused || network.viewer === "guest" || !network.ready) {
      return;
    }
    const timer = setInterval(() => {
      if (AppState.currentState === "active") {
        void refetchHistory();
      }
    }, 30_000);
    return () => clearInterval(timer);
  }, [focused, network.ready, network.viewer, refetchHistory]);
  return { network, posts, query, refetchHistory };
}
