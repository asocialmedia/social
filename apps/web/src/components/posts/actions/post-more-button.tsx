"use client";
import type { UserData } from "@asm/db";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@asm/ui/shadui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@asm/ui/shadui/dropdown-menu";
import {
  Pencil,
  Ban,
  Flag,
  UserRoundX,
  Captions,
  EyeOff,
  Info,
  Hash,
  MoreHorizontal,
  Share2,
  ShieldCheck,
  Subtitles,
  Trash2,
} from "lucide-react";
import dynamic from "next/dynamic";
import type * as React from "react";
import { useCallback, useContext, useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import {
  explainPost,
  FeedExplanationContext,
} from "@/components/home/feed-explanation";
import { SafetyDialog } from "@/components/lazy-safety-dialog";
import { ExternalPostMenu } from "@/components/protocols/external-post-controls";
import { markRecommendationNotInterested } from "@/components/recommendations/recommendation-tracker";
import { useToast } from "@/lib/gooey-toast";
import { canModeratePost } from "@/lib/moderation/moderation";
import { setPopupOpen } from "@/lib/popup-tracker";
import { getPostAttachments } from "@/lib/posts/post-normalize";
import type { PresentedPost as PostData } from "@/lib/posts/presentation";
import { toggleAltReveal, useAltRevealed } from "@/lib/stores/alt-reveal-store";
import { useVideoCaptionsStore } from "@/lib/stores/video-captions-store";
import { cn } from "@/lib/utils";
import { useHideRecommendationPostMutation } from "@/recommendations/mutations";
import { useComposerStore } from "@/store/composer-store";

import { PostAuthorFollow } from "./post-author-follow";

const DeletePostDialog = dynamic(() => import("./delete-post-dialog"));
const PostModerationDialog = dynamic(() => import("./post-moderation-dialog"));
const PostControlsDialog = dynamic(() =>
  import("./post-controls-dialog").then((module) => module.PostControlsDialog)
);
const PostMetaEditorDialog = dynamic(() =>
  import("@/components/tags/post-meta-editor-dialog").then(
    (module) => module.PostMetaEditorDialog
  )
);

const mediaButtonClass =
  "group inline-flex h-10 w-10 items-center justify-center rounded-full border-0 bg-linear-to-b from-[#3a3f4a] to-[#23262e] p-0 text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.15),inset_0_1px_2px_rgba(255,255,255,0.18),0_2px_6px_rgba(0,0,0,0.35)] transition-all duration-200 hover:brightness-110 active:translate-y-px";

interface PostMoreButtonProps {
  className?: string;
  // Extra entries rendered at the top of the dropdown (e.g. the gust player's
  // captions and transcript toggles), styled like the built-in items.
  extraItems?: React.ReactNode;
  post: PostData;
  /** Applies the media page's dark 3D chip styling (same look as the mobile
   * viewer's control buttons) instead of the default pill hover treatment. */
  variant?: "default" | "media-page";
  // The trigger sizes itself (h-7 w-7, sm:h-7.5) and its icon with it. A caller
  // that renders a larger touch target - the gust rail - must be able to scale
  // the glyph to match, otherwise the icon looks undersized inside its own
  // button. The same caveat applies to `className`: because the component sets a
  // `sm:` size, an override needs the `!` modifier to win.
  iconClassName?: string;
}

export const postMenuItemClass = "pill-3d-hover gap-3 rounded-lg px-2 py-2";

function PostOptionsMenu({
  children,
  className,
  iconClassName,
  variant,
}: React.PropsWithChildren<
  Pick<PostMoreButtonProps, "className" | "iconClassName" | "variant">
>) {
  return (
    <DropdownMenu onOpenChange={setPopupOpen}>
      <DropdownMenuTrigger asChild>
        <button
          aria-label="Post options"
          className={cn(
            variant === "media-page"
              ? mediaButtonClass
              : "pill-3d-hover group text-muted-foreground inline-flex h-7 w-7 items-center justify-center rounded-full border-0 p-0 active:translate-y-px sm:h-7.5 sm:w-7.5",
            className,
            "data-[state=open]:opacity-100"
          )}
          onClick={(event) => event.stopPropagation()}
          type="button"
        >
          <MoreHorizontal className={cn("size-4 sm:size-4.5", iconClassName)} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        data-card-interactive
        className="rounded-2xl! p-2"
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function NativePostMoreButton({
  post,
  className,
  iconClassName,
  variant = "default",
  extraItems,
}: PostMoreButtonProps) {
  const { user } = useSession();
  const { toast } = useToast();
  const feedMode = useContext(FeedExplanationContext);
  const [explaining, setExplaining] = useState(false);
  const openComposerForCommunityShare = useComposerStore(
    (state) => state.openComposerForCommunityShare
  );
  const hideMutation = useHideRecommendationPostMutation();
  // The in-flight durable hide per post, so Undo can wait for it before
  // un-hiding (see handleNotInterested).
  const [safety, setSafety] = useState<string | null>(null);
  const [controls, setControls] = useState(false);
  // Leave dialogs mounted after first use so close animations and focus restoration finish.
  const [showDeleteDialog, setShowDeleteDialog] = useState<boolean>();
  const [showEditDialog, setShowEditDialog] = useState<boolean>();
  const [showModerationDialog, setShowModerationDialog] = useState<boolean>();

  // Moderators are the app admin and the author of the post itself. Guests and
  // other users never see the moderation entries.
  const canModerate = canModeratePost(user, post);
  // Edit and hard-delete stay author-only (their server actions check
  // ownership), so a moderator who isn't the author only gets the reversible
  // moderation flags.
  const isOwner = Boolean(user && user.id === post.user.id);
  // Anyone may view alt text - it is reader accessibility info, not an
  // authoring or moderation surface. The toggle reveals it inline below the
  // media grid, so the entry only appears when something is described.
  const attachments = getPostAttachments(post);
  const hasAltText = attachments.some((attachment) => attachment.altText);
  const isAltRevealed = useAltRevealed(post.id);
  const hasVideo = attachments.some(
    (attachment) => attachment.type === "VIDEO"
  );
  const showCaptions = useVideoCaptionsStore((state) => state.showCaptions);
  const toggleCaptions = useVideoCaptionsStore((state) => state.toggleCaptions);

  const handleShowDeleteDialog = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setShowDeleteDialog(true);
    setPopupOpen(true);
  }, []);

  const handleCloseDeleteDialog = useCallback(() => {
    setShowDeleteDialog(false);
    setPopupOpen(false);
  }, []);

  const handleShowEditDialog = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setShowEditDialog(true);
    setPopupOpen(true);
  }, []);

  const handleCloseEditDialog = useCallback(() => {
    setShowEditDialog(false);
    setPopupOpen(false);
  }, []);

  const handleShowModerationDialog = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setShowModerationDialog(true);
    setPopupOpen(true);
  }, []);

  const handleCloseModerationDialog = useCallback(() => {
    setShowModerationDialog(false);
    setPopupOpen(false);
  }, []);

  const handleToggleAlt = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      toggleAltReveal(post.id);
    },
    [post.id]
  );

  const handleToggleCaptions = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      toggleCaptions();
    },
    [toggleCaptions]
  );

  const handleNotInterested = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      markRecommendationNotInterested(post.id);
      hideMutation.mutate(post.id);
      toast({
        description: "You'll see fewer posts like this.",
        duration: 6000,
        title: "Not interested",
      });
    },
    [hideMutation, post.id, toast]
  );

  // Reshare a community post onto the global feed: opens the composer with the
  // source attached, which publishes a new post + CommunityPostShare side row.
  const handleShareToFeed = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!post.community) {
        return;
      }
      openComposerForCommunityShare({
        accentColor: post.community.accentColor,
        communityName: post.community.name,
        communitySlug: post.community.slug,
        sourcePostId: post.id,
      });
    },
    [post.community, post.id, openComposerForCommunityShare]
  );

  return (
    <>
      <PostOptionsMenu
        className={className}
        iconClassName={iconClassName}
        variant={variant}
      >
        <PostAuthorFollow post={post} menu />
        {extraItems}
        {feedMode ? (
          <DropdownMenuItem
            className={postMenuItemClass}
            onSelect={() => setExplaining(true)}
          >
            <Info className="size-4" />
            Why am I seeing this post?
          </DropdownMenuItem>
        ) : null}
        {user && !isOwner ? (
          <>
            <DropdownMenuItem
              className={postMenuItemClass}
              onSelect={() => setSafety("report")}
            >
              <Flag className="size-4" /> Report content
            </DropdownMenuItem>
            <DropdownMenuItem
              className={postMenuItemClass}
              onSelect={() => setSafety("account")}
            >
              <UserRoundX className="size-4" /> Report account
            </DropdownMenuItem>
            <DropdownMenuItem
              className={postMenuItemClass}
              onSelect={() => setSafety("block")}
            >
              <Ban className="size-4" /> Block account
            </DropdownMenuItem>
          </>
        ) : null}
        {user && post.community && !post.moderated ? (
          <DropdownMenuItem
            className="pill-3d-hover rounded-lg px-2 py-2"
            onClick={handleShareToFeed}
          >
            <span className="flex items-center gap-3">
              <Share2 className="size-4" />
              Share to feed
            </span>
          </DropdownMenuItem>
        ) : null}
        {user && !isOwner ? (
          <DropdownMenuItem
            className="pill-3d-hover rounded-lg px-2 py-2"
            onClick={handleNotInterested}
          >
            <span className="flex items-center gap-3">
              <EyeOff className="size-4" />
              Not interested
            </span>
          </DropdownMenuItem>
        ) : null}
        {canModerate ? (
          <DropdownMenuItem
            className="pill-3d-hover rounded-lg px-2 py-2"
            onClick={handleShowModerationDialog}
          >
            <span className="flex items-center gap-3">
              <ShieldCheck className="size-4" />
              Moderation
            </span>
          </DropdownMenuItem>
        ) : null}
        {hasAltText ? (
          <DropdownMenuItem
            className="pill-3d-hover rounded-lg px-2 py-2"
            onClick={handleToggleAlt}
          >
            <span className="flex items-center gap-3">
              <Captions className="size-4" />
              {isAltRevealed ? "Hide alt" : "Show alt"}
            </span>
          </DropdownMenuItem>
        ) : null}
        {hasVideo && !post.moderated ? (
          <DropdownMenuItem
            className="pill-3d-hover rounded-lg px-2 py-2"
            onClick={handleToggleCaptions}
          >
            <span className="flex items-center gap-3">
              <Subtitles className="size-4" />
              {showCaptions ? "Hide captions" : "Show captions"}
            </span>
          </DropdownMenuItem>
        ) : null}
        {isOwner && (
          <DropdownMenuItem
            className={postMenuItemClass}
            onClick={(event) => {
              event.stopPropagation();
              setControls(true);
              setPopupOpen(true);
            }}
          >
            <Pencil className="size-4" />
            Edit post and replies
          </DropdownMenuItem>
        )}
        {isOwner ? (
          <DropdownMenuItem
            className="pill-3d-hover rounded-lg px-2 py-2"
            onClick={handleShowEditDialog}
          >
            <span className="flex items-center gap-3">
              <Hash className="size-4" />
              Edit tags &amp; mentions
            </span>
          </DropdownMenuItem>
        ) : null}
        {isOwner ? (
          <DropdownMenuItem
            className="pill-3d-hover rounded-lg px-2 py-2"
            onClick={handleShowDeleteDialog}
          >
            <span className="flex items-center gap-3">
              <Trash2 className="size-4" />
              Delete
            </span>
          </DropdownMenuItem>
        ) : null}
      </PostOptionsMenu>
      {feedMode && explaining ? (
        <Dialog open onOpenChange={setExplaining}>
          <DialogContent onClick={(event) => event.stopPropagation()}>
            <DialogHeader>
              <DialogTitle>Why am I seeing this post?</DialogTitle>
              <DialogDescription>
                {explainPost(feedMode, {
                  followed: post.user.followers.some(
                    (follow) => follow.followerId === user?.id
                  ),
                  signedIn: Boolean(user),
                  social: Boolean(post.recommendationSources?.length),
                  community: post.community?.slug,
                })}
              </DialogDescription>
            </DialogHeader>
          </DialogContent>
        </Dialog>
      ) : null}

      {canModerate && showModerationDialog !== undefined ? (
        <PostModerationDialog
          onClose={handleCloseModerationDialog}
          open={showModerationDialog}
          post={post}
        />
      ) : null}

      {safety ? (
        <SafetyDialog
          block={safety === "block"}
          close={() => setSafety(null)}
          target={
            safety === "report"
              ? {
                  kind: post.community ? "communityPost" : "post",
                  id: post.id,
                  account: post.user,
                  authorId: post.user.id,
                  label: `@${post.user.username} · ${post.content.slice(
                    0,
                    100
                  )}`,
                }
              : {
                  kind: "account",
                  id: post.user.id,
                  account: post.user,
                  authorId: post.user.id,
                  label: `@${post.user.username}`,
                }
          }
        />
      ) : null}
      {controls && (
        <PostControlsDialog
          post={post}
          close={() => {
            setControls(false);
            setPopupOpen(false);
          }}
        />
      )}
      {showDeleteDialog === undefined ? null : (
        <DeletePostDialog
          onClose={handleCloseDeleteDialog}
          open={showDeleteDialog}
          post={post}
        />
      )}

      {showEditDialog === undefined ? null : (
        <PostMetaEditorDialog
          mentions={(post.mentions ?? []).map(
            (m) => (m as unknown as { user: UserData }).user
          )}
          onClose={handleCloseEditDialog}
          open={showEditDialog}
          postId={post.id}
          tags={post.tags ?? []}
        />
      )}
    </>
  );
}

export default function PostMoreButton(
  props: PostMoreButtonProps & { menuItems?: React.ReactNode }
) {
  if (props.menuItems) {
    return (
      <PostOptionsMenu
        className={props.className}
        variant={props.variant}
        iconClassName={props.iconClassName}
      >
        {props.menuItems}
      </PostOptionsMenu>
    );
  }
  return props.post.external ? (
    <ExternalPostMenu
      post={props.post.external}
      triggerClassName={
        props.variant === "media-page" ? mediaButtonClass : undefined
      }
      className={props.className}
      iconClassName={props.iconClassName}
    />
  ) : (
    <NativePostMoreButton {...props} />
  );
}
