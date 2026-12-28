"use client";

import type { PostData } from "@asm/db";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, FileText, Play } from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useCallback } from "react";

import { useSession } from "@/app/(main)/session-provider";
import UserAvatar from "@/components/layouts/user/user-avatar";
import UserBadge from "@/components/layouts/user/user-badge";
import ExplicitContentGate from "@/components/posts/content/explicit-content-gate";
import ModeratedNotice from "@/components/posts/content/moderated-notice";
import { BlueskyIcon } from "@/components/protocols/bluesky-icon";
import { BlueskyWarning } from "@/components/protocols/bluesky-warning";
import { useExternalPost } from "@/components/protocols/use-external-post";
import Linkify from "@/helpers/global/linkify";
import { isInteractiveTarget } from "@/lib/interactive-target";
import { isPopupOpen } from "@/lib/popup-tracker";
import { externalPostView } from "@/lib/posts/presentation";
import { getPostPath } from "@/lib/seo/seo";
import { cn, formatRelativeDate } from "@/lib/utils";
import { getMediaProxyUrl, getSecureImageUrl } from "@/lib/utils/image-url";
import { withViewTransition } from "@/lib/view-transition";

import { postEmbedFailure, postEmbedRetries } from "./post-embed-failure";

interface PostEmbedProps {
  mine: boolean;
  postId: string;
}

// Carries the status, because the status is the whole answer. React Query keeps the
// error it was given, so a bare Error would lose the one piece of information that
// separates "this post is gone" from "this request failed" -- and the card would go
// back to claiming the first for both.
class PostEmbedFetchError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status: number | undefined) {
    super(message);
    this.name = "PostEmbedFetchError";
    this.status = status;
  }
}

function statusOf(error: unknown): number | undefined {
  return error instanceof PostEmbedFetchError ? error.status : undefined;
}

export function PostEmbed({ mine, postId }: PostEmbedProps) {
  const { user } = useSession();
  const { data, error, isError, isFetching, refetch } = useQuery({
    queryFn: async () => {
      let response: Response;
      try {
        response = await fetch(`/api/posts/${postId}`);
      } catch {
        // No response at all: offline, a dropped connection, an aborted request.
        // Carried as "no status" so it lands on the retryable side, which is the
        // only safe side for a request that never got to ask.
        throw new PostEmbedFetchError("Request failed", undefined);
      }
      if (!response.ok) {
        throw new PostEmbedFetchError(
          response.statusText || "Request failed",
          response.status
        );
      }
      const json = (await response.json()) as { post: PostData };
      return json.post;
    },
    queryKey: ["message-post-embed", postId, user?.id ?? "guest"],
    // Status-aware: a 404 is the server's final answer and repeating the request
    // cannot change it, so retrying it spends a request to be told the same thing.
    retry: postEmbedRetries,
    // A virtualized transcript mounts and unmounts the same post card as rows
    // recycle; a short stale window keeps a fling from refetching each time.
    staleTime: 5 * 60 * 1000,
  });

  if (isError) {
    // The one case where the old copy is true: the server answered, and the answer
    // was "not for you" -- deleted, or in a private community the viewer cannot
    // read. Deliberately no retry control, because there is nothing to retry.
    if (postEmbedFailure(statusOf(error)) === "gone") {
      return (
        <span className="text-xs italic opacity-70">
          <FileText className="mr-1 inline h-3.5 w-3.5" />
          Post no longer available
        </span>
      );
    }
    // Everything else: say what is true, which is that the card could not load, and
    // offer the one action that might fix it. The button refetches this query key,
    // so it also heals every other mounted copy of the same post -- the one in the
    // transcript and the one in the details pane share it.
    return (
      <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
        <FileText className="h-3.5 w-3.5 shrink-0" />
        Couldn&apos;t load this post
        <button
          className="hover:text-foreground underline underline-offset-2 disabled:opacity-60"
          disabled={isFetching}
          onClick={() => {
            void refetch();
          }}
          type="button"
        >
          {isFetching ? "Retrying…" : "Retry"}
        </button>
      </span>
    );
  }

  if (!data) {
    // Loading skeleton shaped like the loaded card (author row, text block,
    // h-40 cover, footer) so the query resolving does not grow the bubble and
    // force the transcript to re-measure mid-scroll.
    return (
      <div
        className={cn(
          "mt-1 w-full max-w-72 animate-pulse overflow-hidden rounded-xl border",
          mine ? "border-white/40 bg-black/25" : "border-border/60 bg-muted/50"
        )}
      >
        <div className="flex items-center gap-2 px-3 pt-2.5">
          <div className="size-6 rounded-lg bg-current opacity-20" />
          <div className="min-w-0 flex-1">
            <div className="h-3 w-1/3 rounded bg-current opacity-20" />
            <div className="mt-1 h-2.5 w-1/4 rounded bg-current opacity-15" />
          </div>
        </div>
        <div className="space-y-1.5 px-3 py-2">
          <div className="h-3 w-3/4 rounded bg-current opacity-20" />
          <div className="h-3 w-2/3 rounded bg-current opacity-20" />
        </div>
        <div className="px-3 pb-2">
          <div className="h-40 w-full rounded-lg bg-current opacity-15" />
        </div>
        <div
          className={cn(
            "flex items-center justify-between gap-2 border-t px-3 py-1.5",
            mine ? "border-white/15" : "border-border/50"
          )}
        >
          <div className="h-2.5 w-16 rounded bg-current opacity-20" />
          <div className="h-2.5 w-12 rounded bg-current opacity-20" />
        </div>
      </div>
    );
  }

  return <PostEmbedCard data={data} />;
}

export function BlueskyPostEmbed({ uri, path }: { uri: string; path: string }) {
  const query = useExternalPost(uri, undefined, false);
  if (!query.data || query.data.id !== uri) {
    return (
      <a
        href={path}
        className="surface-3d text-foreground flex items-center gap-3 rounded-2xl! p-4 text-sm"
      >
        <BlueskyIcon tooltip={false} className="size-5" />
        {query.isPending ? "Loading post…" : "View Bluesky post"}
        <ArrowUpRight size={16} />
      </a>
    );
  }
  return (
    <BlueskyWarning key={query.data.id} item={query.data}>
      <PostEmbedCard data={externalPostView(query.data)} path={path} />
    </BlueskyWarning>
  );
}

// The loaded card, split out so hooks run unconditionally above the
// loading/error early returns in PostEmbed.
function PostEmbedCard({ data, path }: { data: PostData; path?: string }) {
  const sourceLabel = path ? "Bluesky" : "asocialmedia";
  const avatar = data.user.avatarUrl;
  const avatarUrl = avatar && !path ? getSecureImageUrl(avatar) : avatar;
  const href = path ?? getPostPath(data);
  // Images render directly; videos render their extracted thumbnail frame.
  const previews = (data.attachments ?? []).filter(
    (attachment) =>
      attachment.type === "IMAGE" ||
      (attachment.type === "VIDEO" && attachment.thumbnailKey)
  );
  // Gusts use a taller cover image. max-w-full
  // lets the card shrink to fit the bubble instead of overflowing on phones.
  const cardWidth = cn("max-w-full", "w-80");
  const coverHeight = data.isGust ? "h-56" : "h-40";

  // Content: moderated posts show the notice instead of the text. Below it the
  // full-width image/video preview (gated when explicit).
  // The card navigates to the post, but its text carries inline links
  // (@mentions, #hashtags, URL badges) - so it cannot itself be an <a>
  // without nesting links, which breaks hydration. A keyboard-accessible
  // container with the feed's standard click handling instead: inner links,
  // buttons, and open popups never trigger navigation.
  const router = useRouter();

  const handleCardClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (isInteractiveTarget(event.target)) {
        return;
      }
      if (isPopupOpen()) {
        return;
      }
      withViewTransition(() => router.push(href));
    },
    [href, router]
  );

  const handleCardKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.defaultPrevented) {
        return;
      }
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }
      if (isInteractiveTarget(event.target)) {
        return;
      }
      if (isPopupOpen()) {
        return;
      }
      event.preventDefault();
      withViewTransition(() => router.push(href));
    },
    [href, router]
  );

  return (
    <div
      className={cn(
        "surface-3d group mt-1 block cursor-pointer overflow-hidden rounded-2xl! text-left motion-safe:transition-transform motion-safe:hover:scale-[1.01]",
        cardWidth,
        "text-foreground"
      )}
      onClick={handleCardClick}
      onKeyDown={handleCardKeyDown}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a native anchor would nest the embed's mention/hashtag/URL links (and buttons) inside it (hydration error); this container implements link semantics with keyboard handling instead.
      role="link"
      tabIndex={0}
    >
      {/* Author row */}
      <div className="flex items-center gap-2 px-3 pt-2.5">
        <UserAvatar avatarUrl={avatarUrl} size={36} />
        <div className="min-w-0 flex-1">
          <span
            className={cn(
              "flex items-center gap-1 text-sm font-semibold",
              "text-foreground"
            )}
          >
            <span className="truncate">
              {data.user?.displayName || data.user?.username || "Anonymous"}
            </span>
            <UserBadge
              badge={data.user?.badge}
              badges={data.user?.badges}
              communityRoles={data.user?.communityMemberships}
            />
          </span>
          <span
            className={cn("block truncate text-xs", "text-muted-foreground")}
          >
            @{data.user?.username || "unknown"} ·{" "}
            {formatRelativeDate(data.createdAt)}
          </span>
        </div>
        {path ? <BlueskyIcon tooltip={false} className="size-5" /> : null}
      </div>
      <div className="px-3 py-2">
        {data.moderated ? (
          <ModeratedNotice className="w-full" compact kind="post" />
        ) : (
          <Linkify>
            <p className={cn("line-clamp-4 text-sm", "text-foreground")}>
              {data.content || "…"}
            </p>
          </Linkify>
        )}
      </div>

      {!data.moderated && previews.length > 0 ? (
        <div className="px-3 pb-2">
          <div
            className={cn(
              "group/thumb relative w-full overflow-hidden rounded-lg",
              coverHeight
            )}
          >
            {data.explicitContent ? (
              <ExplicitContentGate
                revealKey={data.id}
                className="h-full w-full"
                compact
                label="Explicit"
              >
                <Image
                  alt=""
                  className="h-full w-full object-cover"
                  decoding="async"
                  fill
                  loading="lazy"
                  sizes="(max-width: 640px) 50vw, 320px"
                  src={getMediaProxyUrl(previews[0])}
                  unoptimized
                />
              </ExplicitContentGate>
            ) : (
              <Image
                alt=""
                className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                decoding="async"
                fill
                loading="lazy"
                sizes="(max-width: 640px) 50vw, 320px"
                src={getMediaProxyUrl(previews[0])}
                unoptimized
              />
            )}
            {previews[0].type === "VIDEO" && !data.explicitContent ? (
              <span className="absolute inset-0 flex items-center justify-center bg-black/25">
                <Play className="h-8 w-8 fill-white text-white" />
              </span>
            ) : null}
            {previews.length > 1 && !data.explicitContent ? (
              <span className="absolute right-1.5 bottom-1.5 rounded-full bg-black/60 px-1.5 py-0.5 text-xs font-semibold text-white">
                +{previews.length - 1}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Tags + open */}
      <div
        className={cn(
          "flex items-center justify-between gap-2 border-t px-3 py-1.5",
          "border-border/50"
        )}
      >
        <span className={cn("truncate text-xs", "text-muted-foreground")}>
          {data.tags.length > 0
            ? data.tags
                .slice(0, 3)
                .map((tag) => `#${tag.name}`)
                .join(" ")
            : sourceLabel}
        </span>
        <span
          className={cn(
            "flex shrink-0 items-center gap-0.5 text-xs font-semibold",
            "text-primary"
          )}
        >
          View {data.isGust ? "gust" : "post"}
          <ArrowUpRight className="h-3 w-3" />
        </span>
      </div>
    </div>
  );
}
