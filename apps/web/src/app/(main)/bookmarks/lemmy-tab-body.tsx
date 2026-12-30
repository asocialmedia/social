"use client";

import type { LemmyBookmarkPage } from "@asm/protocols/contracts";
import { Button } from "@asm/ui/shadui/button";
import { useInfiniteQuery } from "@tanstack/react-query";

import { LemmyBookmarkButton } from "@/components/communities/lemmy/bookmark-button";
import {
  LemmyPostCard,
  MatureNotice,
} from "@/components/communities/lemmy/content";
import { useLemmyScope } from "@/components/communities/lemmy/queries";
import FeedViewSkeleton from "@/components/layouts/skeletons/feed-view-skeleton";
import kyInstance from "@/lib/ky";

export default function LemmyTabBody({ viewerId }: { viewerId: string }) {
  const { queryKey, allowExplicit } = useLemmyScope();
  const saved = useInfiniteQuery({
    queryKey: ["lemmy-bookmarks", viewerId, ...queryKey, allowExplicit],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      kyInstance
        .get("/api/protocols/lemmy/bookmarks", {
          searchParams: pageParam ? { cursor: pageParam } : {},
          signal,
          retry: 0,
        })
        .json<LemmyBookmarkPage>(),
    getNextPageParam: (page) => page.nextCursor,
    gcTime: 0,
    retry: false,
  });
  if (saved.isPending) {
    return <FeedViewSkeleton />;
  }
  const items = saved.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <>
      {!items.length && !saved.isError && !saved.hasNextPage ? (
        <p className="text-muted-foreground px-4 py-16 text-center text-sm">
          No bookmarked Lemmy posts yet.
        </p>
      ) : null}
      {items.map(({ id, post, matureCommunity }) => {
        const mature = Boolean(post?.nsfw || matureCommunity);
        if (!post || (mature && !allowExplicit)) {
          return (
            <div
              key={id}
              className="text-muted-foreground border-border/60 flex items-center justify-between gap-3 border-b p-4 text-sm"
            >
              This Lemmy post is unavailable.
              <LemmyBookmarkButton unavailableId={id} viewer={viewerId} />
            </div>
          );
        }
        return (
          <MatureNotice key={id} mature={mature}>
            <LemmyPostCard post={post} matureCommunity={matureCommunity} />
          </MatureNotice>
        );
      })}
      {saved.isError || saved.hasNextPage ? (
        <div className="flex justify-center p-4">
          <Button
            variant="premium-neutral"
            disabled={saved.isFetching}
            onClick={() => {
              if (saved.hasNextPage) {
                void saved.fetchNextPage();
              } else {
                void saved.refetch();
              }
            }}
          >
            {saved.isError ? "Retry loading Lemmy bookmarks" : "Load more"}
          </Button>
        </div>
      ) : null}
    </>
  );
}
