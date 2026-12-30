import type { LemmyPost } from "@asm/protocols/contracts";
import { useRouter } from "expo-router";
import { useState } from "react";

import { toast } from "@/components/feedback/toast";
import { useSessionContext } from "@/features/auth/state/session";
import { bookmarkChanged } from "@/features/bookmarks/lib/bookmark-changes";
import { BookmarkAction } from "@/features/feed/components/post-actions";
import { networkRequest } from "@/features/network/lib/network-api";

async function updateBookmark(id: string | null | undefined, ref?: string) {
  const result = await networkRequest("/api/protocols/lemmy/bookmarks", {
    method: id ? "DELETE" : "POST",
    body: JSON.stringify(id ? { id } : { ref }),
  });
  if (id) {
    return id;
  }
  if (
    !result ||
    typeof result !== "object" ||
    !("id" in result) ||
    typeof result.id !== "string"
  ) {
    throw new Error("Missing bookmark");
  }
  return result.id;
}

export function LemmyBookmarkButton({
  post,
  unavailableId,
}:
  | { post: LemmyPost; unavailableId?: never }
  | { post?: never; unavailableId: string }) {
  const router = useRouter();
  const { user } = useSessionContext();
  const viewer = user?.id;
  const id = unavailableId ?? post?.bookmarkId;
  const [pending, setPending] = useState(false);
  const toggle = async () => {
    if (!viewer) {
      router.push("/(auth)/login");
      return;
    }
    if (pending) {
      return;
    }
    setPending(true);
    try {
      const bookmarkId = await updateBookmark(id, post?.ref);
      bookmarkChanged(
        viewer,
        `lemmy:${post?.id ?? unavailableId}`,
        !id,
        bookmarkId
      );
      toast({
        title: id ? "Bookmark removed" : "Bookmarked",
        description: id
          ? "Removed from your bookmarks."
          : "Find this post in Bookmarks under Lemmy.",
      });
    } catch {
      toast({
        title: "Couldn’t update bookmark",
        description: "Refresh and try again.",
        variant: "destructive",
      });
    }
    setPending(false);
  };
  return (
    <BookmarkAction
      active={Boolean(id)}
      disabled={pending}
      onPress={() => {
        void toggle();
      }}
    />
  );
}
