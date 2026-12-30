"use client";

import type {
  LemmyBookmarkPage,
  LemmyDiscussion,
  LemmyFeed,
  LemmyPost,
} from "@asm/protocols/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";

import { BookmarkToggle } from "@/components/posts/actions/bookmark-toggle";
import { toast } from "@/lib/gooey-toast";

type Target =
  | { post: LemmyPost; unavailableId?: never }
  | { post?: never; unavailableId: string };

export function LemmyBookmarkButton({
  post,
  unavailableId,
  viewer,
}: Target & { viewer: string }) {
  const client = useQueryClient();
  const id = unavailableId ?? post?.bookmarkId;
  const mutation = useMutation({
    mutationFn: async (): Promise<string | null> => {
      const response = await fetch("/api/protocols/lemmy/bookmarks", {
        method: id ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(id ? { id } : { ref: post?.ref }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        throw new Error("Could not update bookmark");
      }
      if (id) {
        return null;
      }
      const result = await response.json();
      if (typeof result?.id !== "string") {
        throw new TypeError("Missing bookmark");
      }
      return result.id;
    },
    onSuccess: (bookmarkId) => {
      const update = (item: LemmyPost) =>
        item.id === post?.id ? { ...item, bookmarkId } : item;
      client.setQueriesData<LemmyFeed | LemmyDiscussion>(
        {
          queryKey: ["lemmy", viewer],
          predicate: ({ queryKey }) =>
            queryKey[3] === "community" || queryKey[3] === "post",
        },
        (data) => {
          if (!data) {
            return data;
          }
          return "posts" in data
            ? { ...data, posts: data.posts.map(update) }
            : { ...data, post: update(data.post) };
        }
      );
      const queryKey = ["lemmy-bookmarks", viewer];
      if (id) {
        client.setQueriesData<InfiniteData<LemmyBookmarkPage>>(
          { queryKey },
          (data) =>
            data && {
              ...data,
              pages: data.pages.map((page) => ({
                ...page,
                items: page.items.filter((item) => item.id !== id),
              })),
            }
        );
      } else {
        void client.invalidateQueries({ queryKey });
      }
      void client.invalidateQueries({ queryKey: ["bookmark-count"] });
      toast({
        title: id ? "Bookmark removed" : "Bookmarked",
        description: id
          ? "Removed from your bookmarks."
          : "Find this post in Bookmarks under Lemmy.",
      });
    },
    onError: () =>
      toast({
        title: "Couldn’t update bookmark",
        description: "Refresh and try again.",
        variant: "destructive",
      }),
  });
  return (
    <BookmarkToggle
      saved={Boolean(id)}
      disabled={mutation.isPending}
      onClick={() => mutation.mutate()}
    />
  );
}
