"use client";

import type { ExternalPost } from "@asm/protocols/contracts";
import { Skeleton } from "@asm/ui/shadui/skeleton";
import { useInView } from "react-intersection-observer";

import { ResponseParentRow } from "@/components/responses/response-parent-card";
import { externalPostView } from "@/lib/posts/presentation";

import { BlueskyUnavailable } from "./bluesky-unavailable";
import { BlueskyWarning } from "./bluesky-warning";
import { useExternalPost } from "./use-external-post";

export function ExternalResponseParent({
  uri,
  quotedBy,
}: {
  uri: string;
  quotedBy?: string;
}) {
  const { ref, inView } = useInView({
    fallbackInView: true,
    rootMargin: "300px",
    triggerOnce: true,
  });
  const query = useExternalPost(uri, undefined, false, quotedBy, inView);
  if (query.isPending) {
    return (
      <div
        ref={ref}
        aria-label="Loading original post"
        aria-busy="true"
        className="flex gap-3 pb-3"
      >
        <Skeleton className="size-9 shrink-0 rounded-xl sm:size-10" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-12 w-full" />
        </div>
      </div>
    );
  }
  if (!query.data || (query.isError && uri.startsWith("https://"))) {
    return (
      <div className="mb-3">
        <BlueskyUnavailable
          uri={uri}
          retrying={query.isFetching}
          message={query.isError ? "Couldn’t reach the original." : undefined}
          onRetry={
            query.isError || quotedBy
              ? () => {
                  void query.refetch();
                }
              : undefined
          }
        />
      </div>
    );
  }
  return <ExternalResponseParentRow post={query.data ?? null} uri={uri} />;
}

export function ExternalResponseParentRow({
  post,
  uri,
}: {
  post: ExternalPost | null;
  uri: string;
}) {
  const presented = post ? externalPostView(post) : null;
  const parent = presented
    ? {
        ...presented,
        user: { ...presented.user, badges: presented.user.badges ?? [] },
      }
    : null;
  return (
    <BlueskyWarning key={uri} item={post ?? {}}>
      <ResponseParentRow
        parent={parent}
        parentPostId={uri}
        external={post ?? undefined}
      />
    </BlueskyWarning>
  );
}
