import { Skeleton } from "@asm/ui/shadui/skeleton";

function HeaderCardSkeleton() {
  return (
    <div className="sidebar-subcard overflow-hidden rounded-2xl">
      <Skeleton className="h-24 w-full rounded-none" />
      <div className="px-3.5 pb-3.5">
        <Skeleton className="relative -mt-7 size-14 rounded-2xl" />
        <div className="mt-2 space-y-1.5">
          <Skeleton className="h-4 w-2/3 rounded-md" />
          <Skeleton className="h-3 w-1/2 rounded-md" />
        </div>
        <Skeleton className="mt-2.5 h-3.5 w-full rounded-md" />
        <Skeleton className="mt-1.5 h-3.5 w-4/5 rounded-md" />
        <div className="mt-3 flex items-center gap-3">
          <Skeleton className="h-3 w-16 rounded-md" />
          <Skeleton className="h-3 w-14 rounded-md" />
        </div>
        <Skeleton className="mt-3.5 h-8 w-full rounded-full" />
      </div>
    </div>
  );
}

function StandardCardSkeleton() {
  return (
    <div className="sidebar-subcard overflow-hidden rounded-2xl p-3.5">
      <Skeleton className="size-12 rounded-2xl" />
      <div className="mt-2.5 space-y-1.5">
        <Skeleton className="h-4 w-3/5 rounded-md" />
        <Skeleton className="h-3 w-2/5 rounded-md" />
      </div>
      <Skeleton className="mt-2.5 h-3.5 w-full rounded-md" />
      <Skeleton className="mt-1.5 h-3.5 w-5/6 rounded-md" />
      <div className="mt-3 flex items-center gap-3">
        <Skeleton className="h-3 w-16 rounded-md" />
        <Skeleton className="h-3 w-14 rounded-md" />
      </div>
      <Skeleton className="mt-3.5 h-8 w-full rounded-full" />
    </div>
  );
}

function NewJoinerCardSkeleton() {
  return (
    <div className="sidebar-subcard overflow-hidden rounded-2xl p-3.5">
      <div className="flex items-center gap-3">
        <Skeleton className="size-11 shrink-0 rounded-2xl" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <Skeleton className="h-4 w-3/5 rounded-md" />
          <Skeleton className="h-3 w-2/5 rounded-md" />
        </div>
      </div>
      <Skeleton className="mt-3.5 h-8 w-full rounded-full" />
    </div>
  );
}

const SKELETON_SLOTS = [
  "header",
  "new",
  "standard",
  "standard",
  "header",
  "new",
  "header",
  "new",
  "standard",
] as const;

export function ExplorePeopleDirectorySkeleton({
  compact = false,
}: {
  compact?: boolean;
}) {
  const slots = compact ? SKELETON_SLOTS.slice(0, 3) : SKELETON_SLOTS;
  return (
    <div
      aria-busy="true"
      aria-label="Loading people"
      className="grid grid-cols-1 items-start gap-4 @min-[640px]:grid-cols-2 @min-[900px]:grid-cols-3"
    >
      {slots.map((variant, index) => {
        if (variant === "header") {
          return <HeaderCardSkeleton key={`skel-${variant}-${index}`} />;
        }
        if (variant === "new") {
          return <NewJoinerCardSkeleton key={`skel-${variant}-${index}`} />;
        }
        return <StandardCardSkeleton key={`skel-${variant}-${index}`} />;
      })}
    </div>
  );
}
