import type { LemmyPost } from "@asm/protocols/contracts";
import { useEffect, useRef } from "react";

import { onBookmarkChange } from "@/features/bookmarks/lib/bookmark-changes";
import { useScreenForeground } from "@/lib/lifecycle/use-screen-foreground";
import { useReconnect } from "@/lib/offline/use-reconnect";

import type { LemmyRequest } from "../lib/lemmy";
import { useScopedLemmy } from "./use-lemmy";
import type { useLemmyViewer } from "./use-lemmy";

export function useLemmyReader(
  viewer: ReturnType<typeof useLemmyViewer>,
  request: Extract<LemmyRequest, { kind: "discussion" | "feed" }>
) {
  const result = useScopedLemmy(viewer, request);
  const { refetch, patchData } = result;
  const userId = viewer.user?.id;
  useEffect(
    () =>
      onBookmarkChange((change) => {
        if (userId !== change.viewer || !change.postId.startsWith("lemmy:")) {
          return;
        }
        const patch = (post: LemmyPost) =>
          change.postId === `lemmy:${post.id}`
            ? { ...post, bookmarkId: change.saved ? change.bookmarkId : null }
            : post;
        patchData((data) => {
          if (!data || !("community" in data)) {
            return data;
          }
          return "post" in data
            ? { ...data, post: patch(data.post) }
            : { ...data, posts: data.posts.map(patch) };
        });
      }),
    [userId, patchData]
  );
  const focused = useScreenForeground();
  const wasFocused = useRef(focused);
  // The resource already loads on mount and whenever the request key changes.
  useEffect(() => {
    const resumed = focused && !wasFocused.current;
    wasFocused.current = focused;
    if (resumed) {
      void refetch();
    }
  }, [focused, refetch]);
  useReconnect(() => {
    if (focused) {
      void refetch();
    }
  });
  return { ...result, focused };
}
