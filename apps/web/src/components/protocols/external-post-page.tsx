"use client";

import type { ExternalPost } from "@asm/protocols/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import dynamic from "next/dynamic";
import { useSearchParams, useRouter } from "next/navigation";
import { useEffect } from "react";

import ClientPost, {
  HeaderBannerWash,
} from "@/app/(main)/posts/[postId]/client-post";
import { useSession } from "@/app/(main)/session-provider";
import { FeedErrorState } from "@/components/feeds/feed-error-state";
import MediaRouteSkeleton from "@/components/layouts/skeletons/media-route-skeleton";
import PostDetailSkeleton from "@/components/layouts/skeletons/post-detail-skeleton";
import kyInstance from "@/lib/ky";
import { getPostAttachments } from "@/lib/posts/post-normalize";
import { getPostMediaPath, getPostPath } from "@/lib/posts/post-url";
import { externalPostView } from "@/lib/posts/presentation";
import { withViewTransition } from "@/lib/view-transition";

import { BlueskyUnavailable } from "./bluesky-unavailable";
import { BlueskyWarning } from "./bluesky-warning";
import { ExternalDiscussion } from "./external-discussion";
import { ExternalResponses } from "./external-responses";
import { useBlueskyProfile } from "./use-bluesky-profile";
import { useExternalPost } from "./use-external-post";

const MediaViewer = dynamic(
  () => import("@/components/home/feedview/media-viewer"),
  { loading: () => <MediaRouteSkeleton /> }
);

export function ExternalPostPage({
  initialPost,
}: {
  initialPost?: ExternalPost;
}) {
  const params = useSearchParams();
  const uri = params.get("uri") ?? "";
  const router = useRouter();
  const mediaIndex = params.get("media");
  const query = useExternalPost(uri, initialPost, mediaIndex === null);

  const session = useSession();
  const isLoggedIn = Boolean(session.user);
  const queryClient = useQueryClient();
  const externalPostData =
    query.isError && uri.startsWith("https://") ? undefined : query.data;

  useEffect(() => {
    if (
      !isLoggedIn ||
      !externalPostData ||
      externalPostData.source === "mastodon" ||
      mediaIndex === null
    ) {
      return;
    }
    const recordVisit = async () => {
      try {
        await kyInstance.post("/api/posts/visit", {
          json: {
            externalPost: externalPostData,
            postId: externalPostData.id,
            uri: externalPostData.id,
          },
        });
        await queryClient.invalidateQueries({ queryKey: ["post-history"] });
      } catch {
        // Best-effort
      }
    };
    void recordVisit();
  }, [isLoggedIn, externalPostData, mediaIndex, queryClient]);

  const uriActor = uri.startsWith("at://")
    ? (uri.slice(5).split("/")[0] ?? "")
    : "";
  const { data: externalAuthor } = useBlueskyProfile(uriActor);

  const fallbackBannerUrl =
    externalAuthor?.bannerUrl || externalAuthor?.avatarUrl || null;
  const fallbackTitle = externalAuthor?.displayName
    ? `${externalAuthor.displayName}'s Post`
    : "Post";
  const providerName = uri.startsWith("https://") ? "Mastodon" : "Bluesky";
  const fallbackSubtitle = externalAuthor?.handle
    ? `@${externalAuthor.handle}`
    : providerName;

  if (query.isPending) {
    return params.has("media") ? (
      <MediaRouteSkeleton />
    ) : (
      <PostDetailSkeleton />
    );
  }
  if (externalPostData) {
    const post = externalPostView(externalPostData);
    if (mediaIndex !== null && post.attachments.length) {
      return (
        <BlueskyWarning key={externalPostData.id} item={externalPostData}>
          <MediaViewer
            standalone
            isOpen
            initialIndex={Math.max(
              0,
              Math.min(Number(mediaIndex) || 0, post.attachments.length - 1)
            )}
            media={getPostAttachments(post)}
            post={post}
            onClose={() => {
              // Pop back to the post page if we have history, otherwise replace
              // to avoid pushing duplicate history entries that trap back navigation.
              if (typeof window !== "undefined" && window.history.length > 1) {
                withViewTransition(() => router.back());
              } else {
                withViewTransition(() => router.replace(getPostPath(post)));
              }
            }}
            onNavigate={(index) =>
              router.replace(getPostMediaPath(post, index), { scroll: false })
            }
          />
        </BlueskyWarning>
      );
    }
    return (
      <BlueskyWarning key={post.id} item={externalPostData}>
        <ClientPost key={post.id} post={post} userData={null} />
      </BlueskyWarning>
    );
  }
  return (
    <main className="mx-auto w-full max-w-2xl">
      <div className="border-border/60 relative flex items-center gap-2.5 overflow-hidden border-b px-3 py-2">
        {fallbackBannerUrl ? (
          <HeaderBannerWash
            bannerUrl={fallbackBannerUrl}
            key={fallbackBannerUrl}
          />
        ) : null}
        <button
          aria-label="Go back"
          className="icon-btn-3d relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full transition-all! duration-300! ease-out! hover:scale-105 active:scale-95"
          onClick={() =>
            typeof window !== "undefined" && window.history.length > 1
              ? withViewTransition(() => router.back())
              : withViewTransition(() => router.push("/"))
          }
          type="button"
        >
          <ArrowLeft className="size-4" />
        </button>
        <div className="relative z-10 min-w-0 flex-1">
          <h1 className="truncate text-base leading-tight font-semibold sm:text-lg">
            {fallbackTitle}
          </h1>
          {fallbackSubtitle ? (
            <p className="text-muted-foreground truncate text-xs leading-tight font-normal">
              {fallbackSubtitle}
            </p>
          ) : null}
        </div>
      </div>
      <div className="mx-4 my-5">
        {uri.startsWith("https://") ? (
          <FeedErrorState
            title="Mastodon post unavailable"
            message="This post couldn’t be verified on its original server."
            isRetrying={query.isFetching}
            onRetry={
              query.isError
                ? () => {
                    void query.refetch();
                  }
                : undefined
            }
          />
        ) : (
          <BlueskyUnavailable
            retrying={query.isFetching}
            onRetry={
              query.isError
                ? () => {
                    void query.refetch();
                  }
                : undefined
            }
          />
        )}
      </div>
      {query.isSuccess && uri.startsWith("at://") ? (
        <ExternalDiscussion post={{ id: uri }} />
      ) : null}
      {uri.startsWith("at://") ? (
        <ExternalResponses uri={uri} hideWhenEmpty />
      ) : null}
    </main>
  );
}
