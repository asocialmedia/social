import { Card } from "@asm/ui/shadui/card";
import { Skeleton } from "@asm/ui/shadui/skeleton";

import CommentsSkeleton from "@/components/layouts/skeletons/comments-skeleton";
import {
  CommunityMobileBarSkeleton,
  CommunityPostContentSkeleton,
} from "@/components/layouts/skeletons/community-page-skeleton";
import { PostCardSkeleton } from "@/components/layouts/skeletons/post-card-skeleton";

function DiscussionSkeleton() {
  return (
    <>
      <div className="border-border/60 flex shrink-0 items-center gap-3 border-b px-3 py-2">
        <Skeleton className="size-10 shrink-0 rounded-full" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <Skeleton className="h-5 w-40 max-w-full" />
          <Skeleton className="h-3 w-28 max-w-full" />
        </div>
        <Skeleton className="h-6 w-20 rounded-full" />
      </div>
      <PostCardSkeleton detail dynamic={false} source="asm" />
      <div className="border-border/60 border-t p-4">
        <Skeleton className="mb-3 h-5 w-40" />
        <CommentsSkeleton showComposer={false} />
      </div>
    </>
  );
}

function SidebarSkeleton() {
  return (
    <aside
      aria-hidden="true"
      className="bg-background border-border/60 sticky top-0 z-30 hidden h-screen w-72 shrink-0 flex-col gap-4 overflow-hidden border-l px-2.5 pt-2.5 pb-6 lg:flex xl:w-80"
    >
      <Skeleton className="h-12 w-full shrink-0 rounded-xl" />
      <Card className="shrink-0 space-y-3 rounded-2xl! p-4">
        <Skeleton className="h-5 w-16" />
        <div className="flex items-center gap-3">
          <Skeleton className="size-11 shrink-0 rounded-xl" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </div>
        <div className="space-y-2">
          <Skeleton className="h-3.5 w-full" />
          <Skeleton className="h-3.5 w-4/5" />
        </div>
        <div className="border-border/60 grid grid-cols-3 gap-3 border-t pt-3">
          {["subscribers", "posts", "active"].map((stat) => (
            <div key={stat} className="space-y-1">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-full" />
            </div>
          ))}
        </div>
        <Skeleton className="h-6 w-36 rounded-full" />
      </Card>
      <Card className="space-y-4 rounded-2xl! p-4">
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-2/3" />
      </Card>
    </aside>
  );
}

export function LemmyReaderSkeleton({
  discussion = false,
}: {
  discussion?: boolean;
}) {
  const label = discussion ? "Loading discussion" : "Loading community";
  return (
    <>
      <section
        aria-busy="true"
        aria-label={label}
        className="border-border/60 mx-auto flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[hsl(var(--background-alt))] sm:border-x lg:max-w-5xl"
      >
        <output className="sr-only">{label}</output>
        <CommunityMobileBarSkeleton />
        {discussion ? (
          <DiscussionSkeleton />
        ) : (
          <CommunityPostContentSkeleton sortCount={4} />
        )}
      </section>
      <SidebarSkeleton />
    </>
  );
}
