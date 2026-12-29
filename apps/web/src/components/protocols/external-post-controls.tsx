"use client";

import type { ExternalPost } from "@asm/protocols/contracts";
import {
  blueskyMediaIsExplicit,
  externalReplyTarget,
} from "@asm/protocols/discovery";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@asm/ui/shadui/dropdown-menu";
import {
  Ban,
  Flag,
  EyeOff,
  MoreHorizontal,
  UserRoundMinus,
} from "lucide-react";
import { useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { FEED_POST_ACTION } from "@/components/home/feedview/feed-post-surface";
import ShareButton from "@/components/home/feedview/share-button";
import { SafetyDialog } from "@/components/lazy-safety-dialog";
import AuraVoteButton from "@/components/posts/actions/aura-vote-button";
import BookmarkButton from "@/components/posts/actions/bookmark-button";
import { PostAuthorFollow } from "@/components/posts/actions/post-author-follow";
import { RespondAction } from "@/components/posts/actions/respond-action";
import { embedImageProxyUrl } from "@/components/posts/embeds/embed-utils";
import { useRequireAuth } from "@/hooks/auth/use-require-auth";
import { getPostUrl } from "@/lib/posts/post-url";
import { externalPostView } from "@/lib/posts/presentation";
import { useComposerStore } from "@/store/composer-store";

import { BlueskyIcon } from "./bluesky-icon";
import { ExternalLikeButton } from "./external-like-button";
import { MastodonIcon } from "./mastodon-icon";
import { useExternalFeedback } from "./use-external-feedback";
import { useExternalInteractions } from "./use-external-interactions";

export function ExternalVoteButton({
  post,
  layout,
}: {
  post: ExternalPost;
  layout?: "menu" | "media";
}) {
  const interaction = useExternalInteractions(post);
  const feedback = useExternalFeedback(post);
  const state = {
    aura: interaction.state.amplifications,
    userVote: interaction.state.amplified ? 1 : 0,
  };
  return (
    <AuraVoteButton
      engagement={
        <ExternalLikeButton
          post={post}
          className={
            layout === "media"
              ? "btn-3d-surface h-9 gap-1.5 px-3 text-[13px]"
              : undefined
          }
        />
      }
      likeCount={post.upstreamCounts.likes ?? null}
      layout={layout}
      authorName={post.author.displayName}
      initialState={state}
      postId={post.id}
      controller={{
        pending: interaction.pending,
        state,
        vote: (value) => {
          if (value === 1) {
            void interaction.mutate({
              action: "amplify",
              active: !interaction.state.amplified,
              uri: post.id,
            });
          } else {
            void feedback("post");
          }
        },
      }}
    />
  );
}
export function ExternalBookmarkButton({
  iconClassName,
  kind,
  post,
  className,
  layout,
}: {
  post: ExternalPost;
  iconClassName?: string;
  kind?: "post" | "gust";
  className?: string;
  layout?: "menu";
}) {
  const interaction = useExternalInteractions(post);
  const state = { isBookmarkedByUser: interaction.state.bookmarked };
  return (
    <BookmarkButton
      iconClassName={iconClassName}
      kind={kind}
      layout={layout}
      className={className}
      initialState={state}
      postId={post.id}
      controller={{
        pending: interaction.pending,
        state,
        toggle: () => {
          void interaction.mutate({
            action: "bookmark",
            active: !interaction.state.bookmarked,
            uri: post.id,
          });
        },
      }}
    />
  );
}
export function ExternalRespondButton({ post }: { post: ExternalPost }) {
  const auth = useRequireAuth();
  const openComposer = useComposerStore((state) => state.openComposer);
  const interaction = useExternalInteractions(post);
  return (
    <RespondAction
      count={interaction.state.responses ?? 0}
      onClick={() => {
        if (!auth.isLoggedIn) {
          auth.goToLogin();
          return;
        }
        openComposer("post", externalReplyTarget(post));
      }}
    />
  );
}
export function ExternalShareButton({
  post,
  className,
}: {
  post: ExternalPost;
  className?: string;
}) {
  const [media] = post.media;
  let thumbnail =
    media?.thumbnailUrl ?? (media?.type === "image" ? media.url : undefined);
  if (!thumbnail && post.externalLink?.thumbnailUrl) {
    thumbnail = embedImageProxyUrl(post.externalLink.thumbnailUrl);
  }
  return (
    <ShareButton
      author={{
        name: post.author.displayName || post.author.handle,
        handle: post.author.handle,
        avatarUrl: post.author.avatarUrl,
        network: post.source === "mastodon" ? "Mastodon" : "Bluesky",
      }}
      thumbnail={blueskyMediaIsExplicit(post) ? undefined : thumbnail}
      externalPost
      className={className}
      defaultTab="link"
      description={post.text}
      dialogTitle="Share Post"
      shareUrl={getPostUrl({ external: post, id: post.id })}
      title={`${post.author.displayName} on asocialmedia`}
    />
  );
}
export function ExternalPostMenu({
  triggerClassName,
  post,
  className,
  iconClassName,
}: {
  post: ExternalPost;
  className?: string;
  iconClassName?: string;
  triggerClassName?: string;
}) {
  const feedback = useExternalFeedback(post);
  const { user } = useSession();
  const [reporting, setReporting] = useState<"report" | "block" | null>(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            aria-label="Post options"
            className={`${triggerClassName ?? FEED_POST_ACTION} ${className ?? ""}`}
            type="button"
          >
            <MoreHorizontal className={iconClassName ?? "size-4 sm:size-4.5"} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="rounded-2xl! p-2">
          <PostAuthorFollow post={externalPostView(post)} menu />
          {user ? (
            <>
              <DropdownMenuItem
                className="pill-3d-hover gap-3 rounded-lg px-2 py-2"
                onSelect={() => setReporting("block")}
              >
                <Ban className="size-4" />
                Block author on Asocialmedia
              </DropdownMenuItem>
              <DropdownMenuItem
                className="pill-3d-hover gap-3 rounded-lg px-2 py-2"
                onSelect={() => setReporting("report")}
              >
                <Flag className="size-4" />
                Report to Asocialmedia
              </DropdownMenuItem>
            </>
          ) : null}
          <DropdownMenuItem
            className="pill-3d-hover gap-3 rounded-lg px-2 py-2"
            onSelect={() => {
              void feedback("post");
            }}
          >
            <EyeOff className="size-4" />
            Not interested
          </DropdownMenuItem>
          <DropdownMenuItem
            className="pill-3d-hover gap-3 rounded-lg px-2 py-2"
            onSelect={() => {
              void feedback("author");
            }}
          >
            <UserRoundMinus className="size-4" />
            Mute author in asocialmedia
          </DropdownMenuItem>
          <DropdownMenuItem
            asChild
            className="pill-3d-hover gap-3 rounded-lg px-2 py-2"
          >
            <a href={post.url} rel="noopener noreferrer" target="_blank">
              {post.source === "mastodon" ? (
                <>
                  <MastodonIcon monochrome /> Open original
                </>
              ) : (
                <>
                  <BlueskyIcon className="text-current" tooltip={false} /> Open
                  on Bluesky
                </>
              )}
            </a>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {reporting ? (
        <SafetyDialog
          block={reporting === "block"}
          close={() => setReporting(null)}
          target={{
            kind: "external",
            id: post.id,
            label: post.url,
            authorId: post.author.id,
            account: {
              username: post.author.handle,
              displayName: post.author.displayName,
              avatarUrl: post.author.avatarUrl,
            },
          }}
        />
      ) : null}
    </>
  );
}
