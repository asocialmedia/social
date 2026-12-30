"use client";

import type { ExternalPost } from "@asm/protocols/contracts";
import {
  externalObjectIdentity,
  filterExternalRecommendations,
} from "@asm/protocols/discovery";
import { useQuery } from "@tanstack/react-query";

import { useSession } from "@/app/(main)/session-provider";
import { useExternalExclusions } from "@/store/feed-source-store";

import { BlueskyUnavailable } from "./bluesky-unavailable";
import {
  ExternalResponseParent,
  ExternalResponseParentRow,
} from "./external-response-parent";
import { readExternalPost } from "./use-external-post";

export function UnavailableQuote({ post }: { post: ExternalPost }) {
  const { user } = useSession();
  const viewer = user?.id ?? "guest";
  const excluded = useExternalExclusions(viewer);
  // Missing quotes may have no URI. Recheck the containing post and its visibility rules on demand.
  const query = useQuery({
    queryKey: ["quote-retry", viewer, post.id, post.revision],
    enabled: false,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const { post: current } = await readExternalPost(post.id, signal, {
        preview: true,
      });
      return current?.id === post.id && !current.unavailableQuote
        ? current
        : null;
    },
  });

  const fresh = query.data;
  if (
    fresh?.quote &&
    filterExternalRecommendations([fresh.quote], excluded).length
  ) {
    return (
      <ExternalResponseParentRow post={fresh.quote} uri={fresh.quote.id} />
    );
  }
  if (fresh?.quotedUri && !fresh.quote) {
    const actor = externalObjectIdentity(fresh.quotedUri)?.actor;
    if (
      actor &&
      !excluded.has(`author:${actor}`) &&
      !excluded.has(`post:${fresh.quotedUri}`)
    ) {
      return (
        <ExternalResponseParent uri={fresh.quotedUri} quotedBy={post.id} />
      );
    }
  }
  let message = "It may be private or removed.";
  if (query.isError) {
    message = "Couldn’t reach the original.";
  } else if (query.isSuccess) {
    message = "The post is still unavailable.";
  }
  return (
    <BlueskyUnavailable
      uri={post.id}
      message={message}
      retrying={query.isFetching}
      onRetry={() => {
        void query.refetch({ cancelRefetch: false });
      }}
    />
  );
}
