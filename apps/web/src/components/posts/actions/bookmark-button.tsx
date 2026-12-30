import { clientLog } from "@asm/config/debug";
import type { BookmarkInfo } from "@asm/db";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";
import { Bookmark, BookmarkCheck, BookmarkX } from "lucide-react";
import { useCallback } from "react";

import {
  MEDIA_MENU_ACTION_CLASS,
  MediaMenuActionContent,
} from "@/components/media/media-menu-action";
import { useRequireAuth } from "@/hooks/auth/use-require-auth";
import { adjustBookmarkCount } from "@/hooks/posts/use-bookmark-count";
import { useToast } from "@/lib/gooey-toast";
import kyInstance from "@/lib/ky";

import { BookmarkToggle } from "./bookmark-toggle";

interface BookmarkButtonProps {
  controller?: { state: BookmarkInfo; toggle: () => void; pending?: boolean };
  className?: string;
  // The trigger sizes itself (h-7 w-7, sm:h-7.5) and its icon with it. A caller
  // that renders a larger touch target - the gust rail, the media viewer - must
  // be able to scale the glyph to match, otherwise the icon looks undersized
  // inside its own button. The same caveat applies to `className`: because the
  // component sets a `sm:` size, an override needs the `!` modifier to win.
  iconClassName?: string;
  initialState: BookmarkInfo;
  kind?: "post" | "gust";
  layout?: "inline" | "menu";
  postId: string;
}

const BookmarkCheckIcon = <BookmarkCheck />;
const BookmarkXIcon = <BookmarkX />;

export default function BookmarkButton({
  className,
  controller,
  iconClassName,
  kind = "post",
  postId,
  initialState,
  layout = "inline",
}: BookmarkButtonProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { isLoggedIn, goToLogin } = useRequireAuth();
  const queryKey: QueryKey = ["bookmark-info", postId];
  const { data: nativeData } = useQuery({
    enabled: !controller,
    initialData: initialState,
    queryFn: () =>
      kyInstance.get(`/api/posts/${postId}/bookmark`).json<BookmarkInfo>(),
    queryKey,
    staleTime: Number.POSITIVE_INFINITY,
  });

  const data = controller?.state ?? nativeData;
  const { mutate, isPending } = useMutation({
    mutationFn: () =>
      data.isBookmarkedByUser
        ? kyInstance.delete(`/api/posts/${postId}/bookmark`)
        : kyInstance.post(`/api/posts/${postId}/bookmark`),
    onError(error, _variables, context) {
      queryClient.setQueryData(queryKey, context?.previousState);
      // Roll back the optimistic count so it can't drift from the server.
      adjustBookmarkCount(queryClient, kind, data.isBookmarkedByUser ? 1 : -1);
      clientLog.error(error);
      toast({
        description: "That didn't go through, give it another try?",
        variant: "destructive",
      });
    },
    onMutate: async () => {
      toast({
        description: data.isBookmarkedByUser
          ? "Removed from your bookmarks"
          : "Post saved, find it anytime in your bookmarks",
        icon: data.isBookmarkedByUser ? BookmarkXIcon : BookmarkCheckIcon,
        title: data.isBookmarkedByUser ? "Bookmark Removed" : "Bookmarked",
      });

      await queryClient.cancelQueries({ queryKey });
      const previousState = queryClient.getQueryData<BookmarkInfo>(queryKey);
      queryClient.setQueryData<BookmarkInfo>(queryKey, () => ({
        isBookmarkedByUser: !previousState?.isBookmarkedByUser,
      }));
      // Optimistically bump the shared count so the sidebar badge and mobile
      // nav update instantly; reconcile against the server on success.
      adjustBookmarkCount(queryClient, kind, data.isBookmarkedByUser ? -1 : 1);

      return { previousState };
    },
    onSettled: () => {
      // Reconcile the optimistic count with the server's authoritative value.
      void queryClient.invalidateQueries({
        queryKey: ["bookmark-count"],
      });
    },
  });

  const handleBookmark = useCallback(() => {
    if (!isLoggedIn) {
      goToLogin();
      return;
    }
    if (controller) {
      controller.toggle();
    } else {
      mutate();
    }
  }, [controller, goToLogin, isLoggedIn, mutate]);

  if (layout === "menu") {
    return (
      <button
        aria-pressed={data.isBookmarkedByUser}
        className={MEDIA_MENU_ACTION_CLASS}
        disabled={isPending || controller?.pending}
        onClick={handleBookmark}
        type="button"
      >
        <MediaMenuActionContent
          icon={Bookmark}
          label={data.isBookmarkedByUser ? "Bookmarked" : "Bookmark"}
          selected={data.isBookmarkedByUser}
        />
      </button>
    );
  }
  return (
    <BookmarkToggle
      saved={data.isBookmarkedByUser}
      disabled={isPending || controller?.pending}
      onClick={handleBookmark}
      className={className}
      iconClassName={iconClassName}
    />
  );
}
