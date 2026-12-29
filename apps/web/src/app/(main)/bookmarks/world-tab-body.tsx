"use client";

import type { HNStory as HnStoryType } from "@asm/aggregator/hackernews";
import noBookmarksImage from "@assets/general/nonotibook.png";
import Image from "next/image";

import InfiniteScrollContainer from "@/components/layouts/feed/infinite-scroll-container";
import FeedViewSkeleton from "@/components/layouts/skeletons/feed-view-skeleton";
import LoadMoreSkeleton from "@/components/layouts/skeletons/load-more-skeleton";
import { useWorldBookmarks } from "@/components/world/bookmarks";
import { WorldCard } from "@/components/world/world-card";
import { fromHackerNews } from "@/lib/world/stories";

export default function WorldTabBody({
  isFetchingNext,
  onBottomReached,
  status,
  stories,
}: {
  isFetchingNext: boolean;
  onBottomReached: () => void;
  status: "error" | "pending" | "success";
  stories: HnStoryType[];
}) {
  const world = useWorldBookmarks();
  if (world.isPending) {
    return <FeedViewSkeleton />;
  }
  if (world.isError) {
    return (
      <p className="text-destructive px-4 py-8 text-center">
        An error occurred while loading World bookmarks.
      </p>
    );
  }
  if (!world.data.length && stories.length === 0 && status === "success") {
    return (
      <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-center">
        <Image
          alt=""
          className="h-40 w-auto object-contain"
          draggable={false}
          height={1024}
          src={noBookmarksImage}
          width={1536}
        />
        <p className="font-medium">No bookmarked World stories.</p>
        <p className="text-muted-foreground text-sm">
          Bookmark World stories to read them later.
        </p>
      </div>
    );
  }
  return (
    <InfiniteScrollContainer onBottomReached={onBottomReached}>
      <div className="flex flex-col">
        <div className="grid gap-4 p-3">
          {world.data.map((story) => (
            <WorldCard key={story.key} story={story} saved />
          ))}
          {status === "pending" && <FeedViewSkeleton />}
          {status === "error" && <p>Couldn’t load Hacker News bookmarks.</p>}
          {stories.map((story) => (
            <WorldCard key={story.id} story={fromHackerNews(story)} saved />
          ))}
        </div>
      </div>
      {isFetchingNext ? <LoadMoreSkeleton /> : null}
    </InfiniteScrollContainer>
  );
}
