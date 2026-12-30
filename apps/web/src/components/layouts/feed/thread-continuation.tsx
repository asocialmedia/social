"use client";

import CommentsSkeleton from "../skeletons/comments-skeleton";
import LoadMoreSkeleton from "../skeletons/load-more-skeleton";
import InfiniteScrollContainer from "./infinite-scroll-container";

export function ThreadContinuation({
  eddies = false,
  query,
}: {
  eddies?: boolean;
  query: {
    isError: boolean;
    isFetching: boolean;
    isFetchingNextPage: boolean;
    fetchNextPage: (options: { cancelRefetch: false }) => Promise<unknown>;
  };
}) {
  if (query.isError) {
    return null;
  }
  if (query.isFetchingNextPage) {
    return eddies ? (
      <CommentsSkeleton showComposer={false} />
    ) : (
      <LoadMoreSkeleton count={1} />
    );
  }
  return (
    <InfiniteScrollContainer
      paused={query.isFetching}
      prefetchDistance={480}
      onBottomReached={() => {
        void query.fetchNextPage({ cancelRefetch: false });
      }}
    />
  );
}
