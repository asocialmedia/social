"use client";

import { useQuery } from "@tanstack/react-query";
import { z } from "zod";

export const mastodonConnectionPath = "/api/protocols/mastodon/oauth";
const connectionSchema = z.object({
  connected: z.boolean(),
  handle: z.string(),
});

export function useMastodonConnection(
  userId: string | undefined,
  options?: { enabled: boolean; staleTime: number }
) {
  return useQuery({
    queryKey: ["mastodon-connection", userId],
    enabled: Boolean(userId) && (options?.enabled ?? true),
    staleTime: options?.staleTime ?? 0,
    queryFn: async ({ signal }) => {
      const response = await fetch(mastodonConnectionPath, {
        cache: "no-store",
        signal,
      });
      if (!response.ok) {
        throw new Error("Account unavailable");
      }
      return connectionSchema.parse(await response.json());
    },
  });
}
