"use client";

import type { PostData } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import { Button } from "@asm/ui/shadui/button";
import { Skeleton } from "@asm/ui/shadui/skeleton";
import { ChevronLeft, ChevronRight, Clapperboard } from "lucide-react";
import { useReducedMotion } from "motion/react";
import Link from "next/link";
import React, { useCallback, useEffect, useRef, useState } from "react";

import { RecommendationTracker } from "@/components/recommendations/recommendation-tracker";
import { mixExplorePosts } from "@/lib/recommendations/mix-explore";

import { ExploreGustTile } from "./explore-gust-tile";

interface ExploreGustsRailProps {
  loading?: boolean;
  gusts: PostData[];
  external?: ExternalPost[];
  onViewAll?: () => void;
}

const EMPTY_EXTERNAL: ExternalPost[] = [];

export const ExploreGustsRail: React.FC<ExploreGustsRailProps> = ({
  gusts,
  loading = false,
  external = EMPTY_EXTERNAL,
  onViewAll,
}) => {
  const reducedMotion = useReducedMotion();
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const entries = mixExplorePosts(
    gusts.filter(
      (post) =>
        !post.moderated &&
        post.attachments.some((media) => media.type === "VIDEO")
    ),
    external.filter((post) =>
      post.media.some((media) => media.type === "video")
    )
  ).slice(0, 32);
  const measure = useCallback(() => {
    const element = scroller.current;
    if (!element) {
      return;
    }
    const left = element.scrollLeft > 2;
    const right =
      element.scrollLeft + element.clientWidth < element.scrollWidth - 2;
    setEdges((current) =>
      current.left === left && current.right === right
        ? current
        : { left, right }
    );
  }, []);
  useEffect(() => {
    const element = scroller.current;
    if (!element || (!entries.length && !loading)) {
      return;
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [measure, entries.length, loading]);
  const slide = (direction: number) =>
    scroller.current?.scrollBy({
      behavior: reducedMotion ? "auto" : "smooth",
      left: direction * scroller.current.clientWidth * 0.8,
    });
  if (!entries.length && !loading) {
    return null;
  }
  return (
    <section
      aria-busy={loading}
      aria-label="Trending Gusts"
      className="mb-6 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="icon-btn-3d flex size-9 shrink-0 items-center justify-center rounded-xl">
            <Clapperboard className="text-primary size-4.5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-foreground truncate text-sm font-semibold">
              Trending Gusts
            </h2>
            <p className="text-muted-foreground truncate text-[11px]">
              Taking off across your networks
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onViewAll ? (
            <Button
              className="text-primary h-8 gap-1 px-2 text-xs font-semibold"
              onClick={onViewAll}
              variant="ghost"
            >
              See all
              <ChevronRight className="size-3.5" />
            </Button>
          ) : (
            <Button
              asChild
              className="text-primary h-8 gap-1 px-2 text-xs"
              variant="ghost"
            >
              <Link href="/gusts">
                Watch feed
                <ChevronRight className="size-3.5" />
              </Link>
            </Button>
          )}
        </div>
      </div>
      <div className="relative">
        {edges.left ? (
          <Button
            aria-label="Previous trending Gusts"
            className="panel-3d absolute top-1/2 left-2 z-10 size-10 -translate-y-1/2 rounded-full! hover:brightness-110"
            size="icon"
            variant="ghost"
            onClick={() => slide(-1)}
          >
            <ChevronLeft className="size-4" />
          </Button>
        ) : null}
        {edges.right ? (
          <Button
            aria-label="Next trending Gusts"
            className="panel-3d absolute top-1/2 right-2 z-10 size-10 -translate-y-1/2 rounded-full! hover:brightness-110"
            size="icon"
            variant="ghost"
            onClick={() => slide(1)}
          >
            <ChevronRight className="size-4" />
          </Button>
        ) : null}
        <div
          className="hide-native-scrollbar flex gap-3 overflow-x-auto overscroll-x-contain pt-0.5 pb-1"
          onScroll={measure}
          ref={scroller}
        >
          {entries.map((entry, index) => (
            <RecommendationTracker
              className="w-36 shrink-0 sm:w-44"
              exposureFeed="trending"
              key={`${entry.source}:${entry.post.id}`}
              networkSource={entry.source}
              networkToken={entry.post.networkRecommendationToken}
              postId={entry.post.id}
            >
              <ExploreGustTile entry={entry} priority={index === 0} />
            </RecommendationTracker>
          ))}
          {loading &&
            ["a", "b", "c", "d", "e", "f"]
              .slice(entries.length)
              .map((key) => (
                <Skeleton
                  aria-hidden
                  key={key}
                  className="aspect-[9/16] w-36 shrink-0 rounded-2xl sm:w-44"
                />
              ))}
        </div>
      </div>
    </section>
  );
};
