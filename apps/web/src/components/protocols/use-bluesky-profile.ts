"use client";

import type { ExternalAuthor } from "@asm/protocols/contracts";
import {
  mastodonAuthorSchema,
  blueskyLabelDecision,
  externalProvider,
  externalAuthorSchema,
} from "@asm/protocols/discovery";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useSession } from "@/app/(main)/session-provider";
import { cachedExternalAuthor } from "@/lib/protocols/external-cache";
import { readProtocolResource } from "@/lib/protocols/read-resource";

export function useBlueskyProfile(
  actor: string,
  initialData?: ExternalAuthor,
  enabled = true
) {
  const client = useQueryClient();
  const { user } = useSession();
  const mastodon = externalProvider(actor) === "mastodon";
  return useQuery({
    enabled: Boolean(actor) && enabled,
    initialData: () => {
      if (mastodon) {
        return;
      }
      if (initialData) {
        return initialData;
      }
      for (const [, data] of client.getQueriesData({})) {
        const author = cachedExternalAuthor(data, actor);
        if (author && blueskyLabelDecision({ author }).visibility === "show") {
          return author;
        }
      }
    },
    initialDataUpdatedAt: 0,
    queryFn: async ({ signal }) => {
      const data = await readProtocolResource(
        `/api/protocols/${externalProvider(actor)}/profile?${new URLSearchParams({ actor })}`,
        signal
      );
      return (
        externalProvider(actor) === "mastodon"
          ? mastodonAuthorSchema
          : externalAuthorSchema
      ).parse(data);
    },
    queryKey: mastodon
      ? ["mastodon-profile", actor, user?.id ?? "guest"]
      : ["bluesky-profile", actor, user?.id ?? "guest"],
    ...(mastodon ? { gcTime: 0 } : {}),
    retry: false,
    staleTime: 60_000,
  });
}
