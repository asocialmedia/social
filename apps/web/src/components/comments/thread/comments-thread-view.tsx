import { Button } from "@asm/ui/shadui/button";
import Link from "next/link";
import type { ReactNode } from "react";

import { FeedErrorState } from "@/components/feeds/feed-error-state";
import CommentsSkeleton from "@/components/layouts/skeletons/comments-skeleton";

import { CommentsEmptyState } from "./comments-empty-state";

const PREVIEW_THREADS = 3;

export function CommentsThreadView({
  label = "Eddies on asocialmedia",
  loading,
  failed,
  empty,
  heading,
  composer,
  pagination,
  pending,
  previewHref,
  children,
  onRetry,
}: {
  label?: string;
  loading: boolean;
  failed: boolean;
  empty: boolean;
  heading?: ReactNode;
  composer: ReactNode;
  pagination?: ReactNode;
  pending?: ReactNode;
  previewHref?: string;
  children: ReactNode;
  onRetry?: () => void;
}) {
  if (loading) {
    return <CommentsSkeleton />;
  }
  // Preview whole threads so expanding a reply never clips its controls.
  const rows: ReactNode[] | null =
    previewHref && Array.isArray(children) ? children : null;
  let errorState = null;
  if (failed) {
    errorState = onRetry ? (
      <FeedErrorState
        message="Couldn't load eddies. Please try again."
        onRetry={onRetry}
      />
    ) : (
      <p
        role="alert"
        className="text-muted-foreground py-8 text-center text-sm"
      >
        Couldn't load eddies. Please reload this post.
      </p>
    );
  }
  return (
    <section className="space-y-4" aria-label={label}>
      {composer}
      {previewHref ? null : pagination}
      {empty ? <CommentsEmptyState /> : null}
      {errorState}
      <div>
        {heading}
        <div className="divide-border/40 divide-y pt-1">
          {pending}
          {rows ? rows.slice(0, PREVIEW_THREADS) : children}
        </div>
      </div>
      {previewHref && rows && (pagination || rows.length > PREVIEW_THREADS) ? (
        <div className="flex justify-center">
          <Button
            asChild
            className="h-8 rounded-full px-4 text-xs"
            variant="premium"
          >
            <Link href={previewHref}>Show more eddies</Link>
          </Button>
        </div>
      ) : null}
    </section>
  );
}
