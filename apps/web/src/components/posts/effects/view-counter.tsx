"use client";

import { skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { viewCountKey } from "@/lib/posts/cache-sync";
import { useIncrementViewMutation } from "@/posts/view/mutations";

interface ViewTrackerProps {
  postId: string;
  viewerId: string;
}

export function usePostViewCount(postId: string | null, fallback: number) {
  const { data } = useQuery<number>({
    queryFn: skipToken,
    queryKey: viewCountKey(postId),
  });
  return Math.max(fallback, data ?? 0);
}

// Observe the article itself. On restored scroll positions the top marker
// can be offscreen while the reader is looking at most of a tall post.
const markerClass = "pointer-events-none block h-px w-px opacity-0";
let sharedObserver: IntersectionObserver | null = null;
const handlers = new Map<Element, () => void>();

function recheckVisibility() {
  if (!document.hidden) {
    for (const target of handlers.keys()) {
      sharedObserver?.unobserve(target);
      sharedObserver?.observe(target);
    }
  }
}

function detach(target: Element) {
  handlers.delete(target);
  sharedObserver?.unobserve(target);
  if (!handlers.size) {
    document.removeEventListener("visibilitychange", recheckVisibility);
  }
}

export default function ViewTracker({ postId, viewerId }: ViewTrackerProps) {
  const { mutate } = useIncrementViewMutation(viewerId);
  const markerRef = useRef<HTMLSpanElement>(null);
  const lastObserved = useRef<string | null>(null);
  useEffect(() => {
    const marker = markerRef.current;
    const key = JSON.stringify([viewerId, postId]);
    if (
      !marker ||
      !viewerId ||
      lastObserved.current === key ||
      typeof IntersectionObserver === "undefined"
    ) {
      return;
    }
    const target =
      marker.closest("article[data-post-id], [data-view-surface]") ?? marker;
    sharedObserver ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (
            entry.isIntersecting &&
            entry.intersectionRatio > 0 &&
            !document.hidden
          ) {
            const handler = handlers.get(entry.target);
            detach(entry.target);
            handler?.();
          }
        }
      },
      { threshold: [0, 0.01] }
    );
    if (!handlers.size) {
      document.addEventListener("visibilitychange", recheckVisibility);
    }
    handlers.set(target, () => {
      lastObserved.current = key;
      mutate(postId);
    });
    sharedObserver.observe(target);
    return () => detach(target);
  }, [mutate, postId, viewerId]);

  return <span aria-hidden="true" className={markerClass} ref={markerRef} />;
}
