"use client";

import { notifyManager, useQueryClient } from "@tanstack/react-query";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import { useCallback, useSyncExternalStore } from "react";

import PostCard from "@/components/home/feedview/post-card";
import { useSession } from "@/lib/auth/session-context";
import { cachedPostPreview } from "@/lib/posts/cached-post-preview";
import { getPostPath } from "@/lib/posts/post-url";
import { isExternalViewerQuery } from "@/lib/protocols/external-cache";

import { CachedPostCardSkeleton } from "./cached-post-card-skeleton";

export function CachedDetailCard() {
  const { user } = useSession();
  const viewer = user?.id ?? "guest";
  const pathname = usePathname();
  const params = useParams<{ postId?: string }>();
  const uri = useSearchParams().get("uri");
  const cache = useQueryClient().getQueryCache();
  const post = useSyncExternalStore<ReturnType<
    typeof cachedPostPreview
  > | null>(
    useCallback(
      (notify: () => void) => {
        const schedule = notifyManager.batchCalls(notify);
        return cache.subscribe((event) => {
          if (
            event.type === "removed" ||
            (event.type === "updated" && event.action.type === "success")
          ) {
            schedule();
          }
        });
      },
      [cache]
    ),
    () => {
      const id = params.postId ?? uri;
      if (!id) {
        return;
      }
      for (const query of cache.getAll()) {
        const key = query.queryKey;
        if (
          !(key[0] === "post-feed" && key[2] === viewer) &&
          !isExternalViewerQuery(key, viewer)
        ) {
          continue;
        }
        const candidate = cachedPostPreview(query.state.data, id);
        if (!candidate?.user || candidate.moderated) {
          continue;
        }
        if (
          candidate.external
            ? pathname === "/network/bluesky" && candidate.external.id === uri
            : getPostPath(candidate) === pathname
        ) {
          return candidate;
        }
      }
    },
    () => null
  );
  if (!post) {
    return <CachedPostCardSkeleton />;
  }
  return (
    <div inert aria-busy="true">
      <PostCard preview post={post} />
    </div>
  );
}
