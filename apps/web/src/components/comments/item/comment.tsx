"use client";

import { replyRestriction } from "@asm/config/post-controls";
import type { CommentData, PostData } from "@asm/db";
import { CornerDownRight } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { EddieBody } from "@/components/comments/item/eddie-body";
import UserBadge from "@/components/layouts/user/user-badge";
import UserTooltip from "@/components/layouts/user/user-tooltip";
import AuraVoteButton from "@/components/posts/actions/aura-vote-button";
import PostLinkedContent from "@/components/posts/content/post-linked-content";
import { ExternalSourceIcon } from "@/components/protocols/mastodon-icon";
import { useRequireAuth } from "@/hooks/auth/use-require-auth";
import { blueskyProfilePath } from "@/lib/protocols/paths";
import type { Media } from "@/lib/types";
import { profilePath } from "@/lib/users/profile-path";
import { cn } from "@/lib/utils";
import { getSecureImageUrl } from "@/lib/utils/image-url";

import {
  CommentAttachments,
  CommentAvatarFallback,
} from "../composer/comment-attachments";
import CommentInput from "../composer/comment-input";
import type { CommentNode } from "../thread/comment-tree";
import { useCommentsRealtimeValue } from "../thread/comments-realtime-context";
import { CommentLinkEmbeds } from "./comment-link-embeds";
import CommentMoreButton from "./comment-more-button";
import { EddieView, ReplyRail } from "./eddie-view";

type CommentWithExtras = CommentData & {
  attachments?: {
    id: string;
    type: Media["type"];
    mimeType?: string;
    thumbnailKey?: string | null;
  }[];
  source?: "asm" | "bluesky" | "mastodon";
  userVote?: number;
  votes?: { userId: string; value: number }[];
};

interface CommentItemProps {
  localActions?: {
    pending: boolean;
    delete: (commentId?: string) => Promise<boolean>;
    reply?: (
      parentId: string,
      content: string,
      requestId: string
    ) => Promise<boolean>;
  };
  applyCreated: (comment: CommentData) => void;
  applyDeleted: (comment: CommentData) => void;
  // Marks the last sibling so its rail segment terminates at the avatar center
  // (the connection point) instead of running the full height of the thread.
  isLast?: boolean;
  node: CommentNode;
  post: PostData | { id: string };
}

export default function CommentItem({
  applyCreated,
  applyDeleted,
  isLast = false,
  node,
  post,
  localActions,
}: CommentItemProps) {
  const { comment, children, depth } = node;
  const { user } = useSession();
  const { goToLogin, isLoggedIn } = useRequireAuth();
  const shared = useCommentsRealtimeValue(post.id);
  const [showReply, setShowReply] = useState(false);
  const attempt = useRef<{ content: string; key: string } | null>(null);
  const reply = localActions?.reply;
  const replyController = reply
    ? {
        maxLength: 1500,
        pending: localActions.pending,
        submit: async (content: string) => {
          if (attempt.current?.content !== content) {
            attempt.current = { content, key: crypto.randomUUID() };
          }
          const ok = await reply(comment.id, content, attempt.current.key);
          if (ok) {
            attempt.current = null;
          }
          return ok;
        },
      }
    : undefined;

  const commentWithExtras = comment as CommentWithExtras;
  const mastodon = commentWithExtras.source === "mastodon";
  const isUpstream =
    mastodon ||
    commentWithExtras.source === "bluesky" ||
    comment.id.startsWith("at://") ||
    Boolean(comment.user?.id.startsWith("did:"));
  const restricted = "userId" in post && replyRestriction(post, user?.id);
  const externalThread = Boolean(localActions || post.id.startsWith("at://"));
  const commentUser = comment.user;
  const username = commentUser?.username ?? "unknown";
  const displayName = commentUser?.displayName || username;
  const isOwnComment = Boolean(user) && commentUser?.id === user?.id;
  const isDeleted = comment.deleted;

  const hasFloatingComposer =
    !externalThread && Boolean(shared?.hasFloatingComposer);

  // When a floating mobile composer is present (on the post detail page), route
  // mobile replies directly to it. Otherwise (home feed, explore, profile),
  // open the inline reply composer on all devices including mobile.
  const handleReplyOpen = useCallback(() => {
    if (!isLoggedIn) {
      goToLogin();
      return;
    }
    if (
      hasFloatingComposer &&
      typeof window !== "undefined" &&
      window.innerWidth < 1024
    ) {
      shared?.setReplyingTo({
        commentId: comment.id,
        content: comment.content,
        username,
      });
      return;
    }
    const next = !showReply;
    setShowReply(next);
    shared?.setReplyOpen(next);
  }, [
    comment.content,
    comment.id,
    goToLogin,
    hasFloatingComposer,
    isLoggedIn,
    shared,
    showReply,
    username,
  ]);

  useEffect(
    () => () => {
      if (showReply) {
        shared?.setReplyOpen(false);
      }
    },
    [shared, showReply]
  );

  let avatarNode = (
    <CommentAvatarFallback
      className="relative z-10 h-10 w-10"
      src={undefined}
    />
  );
  if (!comment.deleted && commentUser) {
    const avatarFallback = (
      <CommentAvatarFallback
        className="h-10 w-10"
        src={
          commentUser.avatarUrl
            ? getSecureImageUrl(commentUser.avatarUrl)
            : undefined
        }
      />
    );
    avatarNode = isUpstream ? (
      <Link
        aria-label={`View @${username}'s profile`}
        className="relative z-10 shrink-0"
        href={blueskyProfilePath(commentUser.id)}
      >
        {avatarFallback}
      </Link>
    ) : (
      <UserTooltip user={commentUser}>
        <Link
          aria-label={`View @${username}'s profile`}
          className="relative z-10 shrink-0"
          href={profilePath(username)}
        >
          {avatarFallback}
        </Link>
      </UserTooltip>
    );
  }

  return (
    <EddieView
      depth={depth}
      mastodon={mastodon}
      isLast={isLast}
      avatar={avatarNode}
      author={
        isDeleted || !commentUser ? (
          <span className="text-muted-foreground text-xs font-medium">
            {comment.accountDeleted ? "Deleted user" : "[deleted]"}
          </span>
        ) : (
          <div
            className={
              mastodon
                ? "flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5"
                : "contents"
            }
          >
            {isUpstream ? (
              <Link
                className={cn(
                  "text-foreground truncate font-semibold hover:underline",
                  mastodon && "max-w-[calc(100%-1.5rem)]"
                )}
                href={blueskyProfilePath(commentUser.id)}
              >
                {displayName}
              </Link>
            ) : (
              <UserTooltip user={commentUser}>
                <Link
                  className="text-foreground truncate font-semibold hover:underline"
                  href={profilePath(username)}
                >
                  {displayName}
                </Link>
              </UserTooltip>
            )}
            {isUpstream ? (
              <ExternalSourceIcon source={commentWithExtras.source} />
            ) : (
              <UserBadge
                badge={commentUser.badge}
                badges={[...(commentUser.badges ?? [])]}
                communityRoles={commentUser.communityMemberships}
              />
            )}
            <Link
              className={cn(
                "text-muted-foreground truncate hover:underline",
                mastodon && "basis-full text-xs leading-5"
              )}
              href={
                isUpstream
                  ? blueskyProfilePath(commentUser.id)
                  : profilePath(username)
              }
            >
              @{username}
            </Link>
          </div>
        )
      }
      createdAt={comment.createdAt}
      actions={
        !isDeleted &&
        user &&
        commentUser && (
          <div className="ml-auto flex shrink-0 items-center opacity-0 transition-opacity group-hover/eddie:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100 [@media(hover:none)]:opacity-100">
            <CommentMoreButton
              own={isOwnComment}
              controller={
                localActions
                  ? {
                      delete: () => localActions.delete(comment.id),
                      pending: localActions.pending,
                    }
                  : undefined
              }
              applyDeleted={applyDeleted}
              className="h-7 w-7 rounded-full"
              comment={comment}
            />
          </div>
        )
      }
      composer={
        showReply &&
        !isDeleted && (
          <div
            className={cn(
              "relative pt-1.5 pb-2.5 pl-8",
              hasFloatingComposer && "hidden lg:block"
            )}
          >
            <ReplyRail isLast={children.length === 0} />
            <CommentInput
              applyCreated={applyCreated}
              autoFocus
              className="my-0"
              key={`reply-${comment.id}`}
              controller={replyController}
              onCancel={() => {
                setShowReply(false);
                shared?.setReplyOpen(false);
              }}
              onSubmitted={() => {
                setShowReply(false);
                shared?.setReplyOpen(false);
              }}
              parentId={comment.id}
              placeholder={`Reply to @${username}...`}
              post={post}
              replyingTo={{ username }}
            />
          </div>
        )
      }
      replies={
        children.length > 0 && (
          <div className="space-y-0">
            {children.map((child, index) => (
              <CommentItem
                applyCreated={applyCreated}
                applyDeleted={applyDeleted}
                isLast={index === children.length - 1}
                key={child.comment.id}
                localActions={localActions}
                node={child}
                post={post}
              />
            ))}
          </div>
        )
      }
    >
      {isDeleted ? (
        <p className="text-muted-foreground text-[15px] italic">
          {comment.accountDeleted
            ? "This account was deleted."
            : "This comment has been deleted."}
        </p>
      ) : (
        <>
          <EddieBody content={comment.content}>
            <PostLinkedContent
              content={comment.content}
              source={commentWithExtras.source}
            />
          </EddieBody>
          <CommentAttachments
            attachments={commentWithExtras.attachments ?? []}
            viewerId={user?.id}
          />
          {commentWithExtras.source === "mastodon" ? null : (
            <CommentLinkEmbeds content={comment.content} />
          )}
        </>
      )}

      {!isDeleted && !isUpstream && (
        <div className="mt-1 flex items-center gap-1.5">
          <AuraVoteButton
            authorName={displayName}
            commentId={comment.id}
            expandable={false}
            initialState={{
              aura: comment.aura ?? 0,
              userVote:
                commentWithExtras.userVote ??
                comment.vote?.[0]?.value ??
                commentWithExtras.votes?.[0]?.value ??
                0,
            }}
            middleAction={
              !restricted &&
              (!externalThread || localActions?.reply) && (
                <button
                  aria-label="Reply to eddie"
                  className="pill-3d-hover text-muted-foreground hover:text-foreground inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-full border-0 px-2 text-xs font-medium active:translate-y-px sm:h-7.5 sm:text-[13px]"
                  onClick={handleReplyOpen}
                  type="button"
                >
                  <CornerDownRight className="size-3.5 sm:size-4" />
                  <span>Reply</span>
                </button>
              )
            }
            postId={post.id}
          />
        </div>
      )}
    </EddieView>
  );
}
