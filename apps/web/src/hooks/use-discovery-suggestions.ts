"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { useNetworkSettings } from "@/hooks/feed/use-network-settings";
import { CARD_QUERY_POLICY } from "@/lib/cards/query-policy";
import { discoverySuggestionsSchema } from "@/lib/recommendations/suggestion-types";

export function useDiscoverySuggestions(
  enabled = true,
  profileId?: string,
  useActiveProfileOnServer = false
) {
  const { user } = useSession();
  const network = useNetworkSettings();
  const activeProfile = useActiveProfileOnServer
    ? undefined
    : (profileId ?? network.settings.preferences.activeProfileId);
  return useQuery({
    enabled: enabled && (useActiveProfileOnServer || network.ready),
    queryFn: async ({ signal }) => {
      const url = new URL(
        "/api/recommendations/suggestions",
        typeof window === "undefined"
          ? "http://localhost"
          : window.location.origin
      );
      url.searchParams.set("federated", "1");
      if (activeProfile) {
        url.searchParams.set("profile", activeProfile);
      }
      const response = await fetch(url.toString(), {
        cache: "no-store",
        signal,
      });
      if (!response.ok) {
        throw new Error("Couldn't load suggestions");
      }
      return discoverySuggestionsSchema.parse(await response.json());
    },
    queryKey: [
      "discovery-suggestions",
      user?.id ?? "guest",
      useActiveProfileOnServer ? "active" : network.scope,
      activeProfile,
    ],
    refetchOnWindowFocus: false,
    retry: false,
    ...CARD_QUERY_POLICY,
  });
}

export function useSearchLearning() {
  const { user } = useSession();
  const client = useQueryClient();
  return useCallback(
    async (
      query: string,
      author?: { id: string; source: "asm" | "bluesky" | "mastodon" }
    ) => {
      if (!user || query.trim().length < 2) {
        return;
      }
      try {
        const response = await fetch("/api/recommendations/search", {
          body: JSON.stringify({
            authorId: author?.id,
            query: query.trim().slice(0, 80),
            source: author?.source,
          }),
          headers: { "content-type": "application/json" },
          keepalive: true,
          method: "POST",
        });
        if (response.ok) {
          window.dispatchEvent(new Event("network:learned"));
          await client.invalidateQueries({
            queryKey: ["discovery-suggestions", user.id],
          });
        }
      } catch {
        // Search learning must never delay opening a result.
      }
    },
    [user, client]
  );
}
