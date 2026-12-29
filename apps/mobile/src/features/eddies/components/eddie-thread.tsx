import { replyReportKind } from "@asm/messages";
import {
  firstEddieChange,
  getEddiePreview,
  isEddieProcessing,
  usePendingEddies,
} from "@asm/ui/lib/eddie-outbox";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { CornerDownRight, MessageCircleX } from "lucide-react-native";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import noCommentsImage from "@/assets/images/nocomments.png";
import noMediaImage from "@/assets/images/nomedia.png";
import { UserAvatar } from "@/components/avatar/user-avatar";
import { toast } from "@/components/feedback/toast";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { ORANGE_GRADIENT } from "@/components/surface/recipes";
import { authClient } from "@/features/auth/lib/auth-client";
import { deleteEddie } from "@/features/composer/lib/publish-api";
import { FeedErrorState } from "@/features/feed/components/feed-error-state";
import { ACTION_ICONS, MoreMenu } from "@/features/feed/components/more-menu";
import type {
  MenuAnchor,
  MoreMenuEntry,
} from "@/features/feed/components/more-menu";
import {
  MoreButton,
  VoteCluster,
} from "@/features/feed/components/post-actions";
import type { FeedComment, VoteInfo } from "@/features/feed/lib/feed-api";
import { fetchCommentsPage } from "@/features/feed/lib/feed-api";
import { formatRelativeDate } from "@/features/feed/lib/feed-types";
import { BioContent } from "@/features/home/components/bio-content";
import { applyCountDelta } from "@/features/post/lib/comment-count-deltas";
import { usePostStream } from "@/features/post/lib/use-post-stream";
// Eddie thread, port of web's comments/thread/comments.tsx + item/comment
// .tsx, in two variants:
// - "card" (feed card expansion, web FeedComments): top composer, inline
//   reply composers, a 480px clamp with a fade and the premium "Show more
//   eddies" pill that opens the post page
// - "page" (post screen): the floating bottom bar is the composer (web's
//   hasFloatingComposer), Reply targets it, "Load previous eddies" pages in
//   place, and the head refetches every 8s like web's polling
// Rows: 40px squircle avatar with the avatar ring, name + badge + @handle +
// · date, linked body, image/GIF attachment, aura vote cluster, "Reply", and
// on your own eddies the `...` menu with the red "Delete" (confirm dialog,
// then a soft delete mirrored locally). Replies indent 32px with curved rail
// connectors, up to depth 6. The flat API page is shaped into the tree
// client-side (eddie-tree.ts); new eddies from any composer merge in at once.
import { SafetyDialog } from "@/features/settings/components/safety-dialog";
import { imageCachePolicy } from "@/lib/cache/image-cache";
import { logError, logWarn } from "@/lib/lifecycle/telemetry";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { createExpoPoller } from "@/lib/network/expo-poller";
import { LOGIN_BUTTON_SHADOWS, useAppTheme } from "@/theme";

import { eddieReceipts, subscribeEddieCreated } from "../lib/eddie-events";
import {
  createEddiePageRefresh,
  refreshEddieMedia,
} from "../lib/eddie-page-refresh";
import {
  AVATAR_CENTER,
  COMMENT_INSET,
  COMMENT_TOP,
  COMMENT_AVATAR_SIZE,
  REPLY_INDENT,
} from "../lib/eddie-rail";
import {
  buildEddieTree,
  mergeEddies,
  withCreatedEddie,
  withDeletedEddie,
} from "../lib/eddie-tree";
import type { EddieNode } from "../lib/eddie-tree";
import { useEddieComposerStore } from "../state/eddie-composer-store";
import { DeleteEddieDialog } from "./delete-eddie-dialog";
import { EddieAuthorLine } from "./eddie-author-line";
import { EddieComposer } from "./eddie-composer";
import { EddieLinkEmbeds } from "./eddie-link-previews";
import { EddieRail, EddieRowLayout } from "./eddie-row-layout";

export { EddieRail } from "./eddie-row-layout";

const POLL_MS = 8000;

// The entry list is pure data so it can be unit tested, which means the glyph
// lives with the panel. This row is the one place that hand-builds a single
// entry, so it takes the glyph from the same map.
export const DELETE_ENTRY: MoreMenuEntry[] = [
  {
    action: { type: "delete" },
    destructive: true,
    icon: ACTION_ICONS.delete,
    label: "Delete",
  },
];

// Eddie media is images and GIFs only; GIFs stream the original so they
// keep animating, stills use the md webp rung.
function eddieImageUrl(
  apiBase: string,
  media: { id: string; mimeType?: string | null }
): string {
  const base = apiBase.replace(/\/+$/, "");
  return media.mimeType === "image/gif"
    ? `${base}/api/media/${media.id}`
    : `${base}/api/media/${media.id}/v/md-webp.webp`;
}

function EddieImage({
  apiBase,
  media,
  viewerId,
}: {
  apiBase: string;
  viewerId?: string;
  media: {
    id: string;
    mimeType?: string | null;
    status?: string;
    altText?: string | null;
  };
}) {
  const { theme } = useAppTheme();
  const [failed, setFailed] = useState(false);
  if (isEddieProcessing(media.status)) {
    const uri = getEddiePreview(viewerId, media.id);
    return (
      <View style={styles.attachment}>
        {uri ? (
          <Image
            accessibilityLabel={media.altText || "Eddie attachment"}
            contentFit="contain"
            source={{ uri }}
            style={styles.attachmentImage}
          />
        ) : null}
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: theme.dividerText }}
        >
          Processing attachment…
        </Text>
      </View>
    );
  }
  return (
    <View style={styles.attachment}>
      <Image
        accessibilityLabel={media.altText || "Eddie attachment"}
        cachePolicy={imageCachePolicy(
          eddieImageUrl(apiBase, media),
          media.mimeType === "image/gif"
        )}
        contentFit="contain"
        onError={() => setFailed(true)}
        source={failed ? noMediaImage : { uri: eddieImageUrl(apiBase, media) }}
        style={styles.attachmentImage}
      />
    </View>
  );
}

export interface RowHandlers {
  restricted?: boolean;
  allowLocalReply?: boolean;
  onVoteConfirmed?: (commentId: string, vote: VoteInfo) => void;
  onDelete: (commentId: string) => void;
  onLayoutRow: (commentId: string, yWithinParent: number) => void;
  onMore: (commentId: string, anchor: MenuAnchor) => void;
  // Opens the given author's profile, as web's linked name and avatar do.
  onOpenAuthor: (username: string) => void;
  onReply: (node: EddieNode) => void;
  onRequireLogin: () => void;
}

// Summed y from `node` down to `targetId`, or null when it is not below.
function offsetWithin(
  nodes: readonly EddieNode[],
  targetId: string,
  parentY = 0
): number | null {
  for (const node of nodes) {
    const ownY = rowOffsetRegistry.get(node.comment.id);
    const absolute = parentY + (ownY ?? 0);
    if (node.comment.id === targetId) {
      return absolute;
    }
    const found = offsetWithin(node.children, targetId, absolute);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

// Rows publish their offset here as they lay out. Module scope because the
// offsets describe the tree, not any one mount, and a remount with the same
// comments should resolve to the same answer.
const rowOffsetRegistry = new Map<string, number>();

export function EddieRow({
  apiBase,
  handlers,
  inlineReplyFor,
  isLast,
  node,
  onCloseInlineReply,
  postId,
  viewerId,
}: {
  apiBase: string;
  handlers: RowHandlers;
  inlineReplyFor: string | null;
  isLast: boolean;
  node: EddieNode;
  onCloseInlineReply: () => void;
  postId: string;
  viewerId: string | undefined;
}) {
  const { theme } = useAppTheme();
  const {
    onLayoutRow,
    onOpenAuthor,
    onVoteConfirmed: handleVoteConfirmed,
  } = handlers;
  const { comment, depth } = node;
  const commentUser = comment.user ?? null;
  const username = commentUser?.username || "unknown";
  const name = commentUser?.displayName || username;
  const isDeleted = Boolean(comment.deleted);
  const showDeletedLabel = isDeleted || !commentUser;
  const hasChildren = node.children.length > 0;
  const replying = inlineReplyFor === comment.id;
  const [safetyAnchor, setSafetyAnchor] = useState<MenuAnchor | null>(null);
  const [safety, setSafety] = useState<string | null>(null);
  const isOwn = Boolean(viewerId && commentUser?.id === viewerId);
  const isMastodon = comment.id.startsWith("https://");
  const isUpstream =
    isMastodon ||
    (comment as { source?: string }).source === "bluesky" ||
    comment.id.startsWith("at://") ||
    Boolean(commentUser?.id?.startsWith("did:"));
  const isExternal =
    postId.startsWith("https://") ||
    postId.startsWith("world:") ||
    postId.startsWith("at://") ||
    isUpstream;
  const attachments = (comment.attachments ?? []).filter(
    (media) =>
      media && (media.type === "IMAGE" || media.mimeType?.startsWith("image/"))
  );

  return (
    <EddieRowLayout
      id={comment.id}
      onLayoutRow={onLayoutRow}
      depth={depth}
      isLast={isLast}
      hasReplies={hasChildren || replying}
      avatar={
        <Pressable
          accessibilityLabel={`Open ${name}'s profile`}
          accessibilityRole="link"
          disabled={isDeleted || !username || username === "unknown"}
          onPress={() =>
            onOpenAuthor(isUpstream ? (commentUser?.id ?? username) : username)
          }
        >
          <UserAvatar
            radius={12}
            size={COMMENT_AVATAR_SIZE}
            url={commentUser?.avatarUrl}
          />
        </Pressable>
      }
      replies={
        <>
          {replying && !isDeleted ? (
            <View style={styles.replyComposer}>
              <EddieRail avatarCenter={AVATAR_CENTER} isLast={!hasChildren} />
              <EddieComposer
                autoFocus
                inline
                onCancel={onCloseInlineReply}
                onPosted={onCloseInlineReply}
                parentId={comment.id}
                placeholder={`Reply to @${username}...`}
                postId={postId}
                replyingTo={{ username }}
              />
            </View>
          ) : null}

          {node.children.map((child, index) => (
            <EddieRow
              apiBase={apiBase}
              handlers={handlers}
              inlineReplyFor={inlineReplyFor}
              isLast={index === node.children.length - 1}
              key={child.comment.id}
              node={child}
              onCloseInlineReply={onCloseInlineReply}
              postId={postId}
              viewerId={viewerId}
            />
          ))}
        </>
      }
    >
      <View style={styles.commentHeadRow}>
        <EddieAuthorLine
          name={name}
          username={username}
          date={formatRelativeDate(comment.createdAt)}
          bluesky={isUpstream && !isMastodon}
          mastodon={isMastodon}
          deleted={showDeletedLabel}
          accountDeleted={comment.accountDeleted}
          user={commentUser}
          onOpenAuthor={() =>
            onOpenAuthor(isUpstream ? (commentUser?.id ?? username) : username)
          }
        />
        {viewerId && !isOwn && commentUser && !isDeleted ? (
          <>
            <MoreButton onPress={setSafetyAnchor} />
            {safetyAnchor ? (
              <MoreMenu
                anchor={safetyAnchor}
                entries={[
                  {
                    action: { type: "report" },
                    label: "Report reply",
                    icon: ACTION_ICONS.report,
                  },
                  {
                    action: { type: "block" },
                    label: isUpstream
                      ? "Block author on Asocialmedia"
                      : "Block author",
                    icon: ACTION_ICONS.block,
                    destructive: true,
                  },
                ]}
                onClose={() => setSafetyAnchor(null)}
                onAction={(action) => {
                  setSafetyAnchor(null);
                  setSafety(action.type);
                }}
              />
            ) : null}
            {safety ? (
              <SafetyDialog
                block={safety === "block"}
                close={() => setSafety(null)}
                target={{
                  kind: replyReportKind(comment.id, postId),
                  id: comment.id,
                  account: commentUser,
                  authorId: commentUser.id,
                  label: (comment.content ?? "").slice(0, 100),
                }}
              />
            ) : null}
          </>
        ) : null}
        {isOwn && !isDeleted ? (
          <MoreButton
            onPress={(anchor) => handlers.onMore(comment.id, anchor)}
          />
        ) : null}
      </View>
      {isDeleted ? (
        <Text style={[styles.deletedBody, { color: theme.dividerText }]}>
          {comment.accountDeleted
            ? "This account was deleted."
            : "This comment has been deleted."}
        </Text>
      ) : null}
      {!isDeleted && comment.content ? (
        <View style={styles.commentBio}>
          <BioContent
            apiBase={apiBase}
            bio={comment.content}
            sourceProvider={isMastodon ? "mastodon" : undefined}
            textSize={{ fontSize: 15, lineHeight: 22 }}
          />
        </View>
      ) : null}
      {isDeleted
        ? null
        : attachments.map((media) => (
            <EddieImage
              apiBase={apiBase}
              key={media.id}
              media={media}
              viewerId={viewerId}
            />
          ))}
      {isDeleted || isMastodon ? null : (
        <EddieLinkEmbeds apiBase={apiBase} content={comment.content} />
      )}
      {!isDeleted && !isUpstream ? (
        <View style={styles.commentActions}>
          <VoteCluster
            onVoteConfirmed={handleVoteConfirmed}
            aura={comment.aura ?? 0}
            authorName={name}
            commentId={comment.id}
            middleAction={
              handlers.restricted ||
              (isExternal && !handlers.allowLocalReply) ? null : (
                <Pressable
                  accessibilityLabel="Reply to eddie"
                  accessibilityRole="button"
                  hitSlop={6}
                  onPress={() => handlers.onReply(node)}
                  style={styles.replyBtn}
                >
                  <CornerDownRight color={theme.dividerText} size={14} />
                  <Text
                    style={[styles.replyText, { color: theme.dividerText }]}
                  >
                    Reply
                  </Text>
                </Pressable>
              )
            }
            onRequireLogin={() => handlers.onRequireLogin()}
            postId={postId}
            userVote={comment.userVote ?? comment.votes?.[0]?.value ?? 0}
            viewerId={viewerId ?? null}
          />
        </View>
      ) : null}
    </EddieRowLayout>
  );
}

function EddieSkeleton() {
  const { theme } = useAppTheme();
  return (
    <View style={styles.skeletonRow}>
      <View
        style={[styles.skeletonAvatar, { backgroundColor: theme.dividerLine }]}
      />
      <View style={styles.skeletonBody}>
        <View
          style={[
            styles.skeletonBar,
            { backgroundColor: theme.dividerLine, width: 120 },
          ]}
        />
        <View
          style={[
            styles.skeletonBar,
            { backgroundColor: theme.dividerLine, width: "70%" },
          ]}
        />
      </View>
    </View>
  );
}

export interface EddieThreadProps {
  restriction?: string | null;
  // Fires once the deep-scroll target's offset inside this thread is known.
  onCommentOffset?: (commentId: string, yInThread: number) => void;
  postId: string;
  // Threaded cards carry tighter card padding, so the gap above the
  // border matches web's thread rhythm (pb-2) instead of the full pb-4.
  tight?: boolean;
  // "reels" is the gust drawer: composer on top with the reels-input look,
  // the whole thread unclamped with "Load previous eddies", and web's 8s
  // refetch while the drawer is open.
  variant?: "card" | "page" | "reels";
  viewerId: string | undefined;
  // Web's ?comment= deep scroll: the eddie to bring into view.
  scrollToCommentId?: string | null;
}

// Reset page and stream state together when a recycled card changes owner.
export function EddieThread(props: EddieThreadProps) {
  return (
    <EddieThreadContent
      key={JSON.stringify([props.postId, props.viewerId, props.restriction])}
      {...props}
    />
  );
}

function EddieThreadContent({
  restriction,
  onCommentOffset,
  postId,
  scrollToCommentId = null,
  tight = false,
  variant = "card",
  viewerId,
}: EddieThreadProps) {
  const { theme } = useAppTheme();
  const router = useRouter();
  const setReplyingTo = useEddieComposerStore((state) => state.setReplyingTo);
  const [comments, setComments] = useState<FeedComment[]>([]);
  const pageRefresh = useRef(createEddiePageRefresh());
  const nextPendingPage = useEffectEvent(() =>
    pageRefresh.current.next(comments)
  );
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [status, setStatus] = useState<"error" | "loading" | "ready">(
    "loading"
  );
  const [inlineReplyFor, setInlineReplyFor] = useState<string | null>(null);
  const [menu, setMenu] = useState<{
    anchor: MenuAnchor;
    commentId: string;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const apiBase = getApiBaseUrl();
  const isPage = variant === "page";
  const isReels = variant === "reels";
  // Page and reels both page backwards in place instead of linking out.
  const pagesInPlace = isPage || isReels;

  const loadHead = async (): Promise<boolean> => {
    try {
      const cookie = await authClient.getCookie();
      const page = await fetchCommentsPage(postId, null, { apiBase, cookie });
      setComments((current) => mergeEddies(current, page.comments));
      pageRefresh.current.record(null, page);
      setCursor((current) => current ?? page.previousCursor);
      setHasMore((current) => current || page.previousCursor !== null);
      return true;
    } catch (error) {
      logWarn("eddies.load_failed", {
        reason: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const cookie = await authClient.getCookie();
        const page = await fetchCommentsPage(postId, null, { apiBase, cookie });
        if (cancelled) {
          return;
        }
        pageRefresh.current.record(null, page);
        setComments((current) => mergeEddies(page.comments, current));
        setCursor(page.previousCursor);
        setHasMore(page.previousCursor !== null);
        setStatus("ready");
      } catch (error) {
        if (!cancelled) {
          setStatus("error");
          logWarn("eddies.load_failed", {
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiBase, postId]);

  // Eddies from composers outside this list (the floating bar) merge in.
  useEffect(
    () =>
      subscribeEddieCreated(postId, (created) => {
        setComments((current) => withCreatedEddie(current, created));
        setStatus("ready");
      }),
    [postId]
  );

  // Web holds an SSE connection open for every mounted thread (card included:
  // a standalone Comments opens its own connection when no shared provider
  // exists) and applies created and deleted events as they land, so an eddie
  // posted elsewhere appears without waiting for a tick. The poll below stays
  // as the fallback: the stream and the poll both re-read on reconnect, so
  // they cannot disagree. Guests get the poll only (web's `!user` rule): the
  // stream endpoint is auth-gated and stops on 401.
  usePostStream({
    enabled: true,
    kind: "comments",
    onEvent: (event) => {
      if (event.kind === "created") {
        eddieReceipts.observe(event.payload as FeedComment);
      }
      const delta = event.kind === "created" ? 1 : -1;
      if (firstEddieChange((event.payload as FeedComment).id, delta)) {
        applyCountDelta({ field: "comments", postId }, delta);
      }
      setComments((current) => {
        if (event.kind === "created") {
          return withCreatedEddie(current, event.payload as FeedComment);
        }
        return withDeletedEddie(current, (event.payload as FeedComment).id);
      });
      setStatus("ready");
    },
    postId,
  });

  // Keep the head current and rotate through at most one older page per tick.
  useEffect(() => {
    let cancelled = false;
    const poller = createExpoPoller({
      intervalMs: POLL_MS,
      skipInitialPoll: true,
      onPoll: async () => {
        try {
          const cookie = await authClient.getCookie();
          const page = await fetchCommentsPage(postId, null, {
            apiBase,
            cookie,
          });
          if (cancelled) {
            return;
          }
          pageRefresh.current.record(null, page);
          setComments((current) => mergeEddies(current, page.comments));
          const pendingCursor = nextPendingPage();
          if (pendingCursor) {
            const older = await fetchCommentsPage(postId, pendingCursor, {
              apiBase,
              cookie,
            });
            if (!cancelled) {
              pageRefresh.current.record(pendingCursor, older);
              setComments((current) =>
                refreshEddieMedia(current, older.comments)
              );
            }
          }
        } catch {
          // Polling is best-effort; the next tick tries again.
        }
      },
    });
    poller.start();
    return () => {
      cancelled = true;
      poller.stop();
    };
  }, [apiBase, postId]);

  const loadMore = async () => {
    if (loadingMore || !hasMore) {
      return;
    }
    setLoadingMore(true);
    try {
      const cookie = await authClient.getCookie();
      const page = await fetchCommentsPage(postId, cursor, { apiBase, cookie });
      pageRefresh.current.record(cursor, page);
      setComments((current) => mergeEddies(current, page.comments));
      setCursor(page.previousCursor);
      setHasMore(page.previousCursor !== null);
    } catch (error) {
      logWarn("eddies.load_more_failed", {
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    setLoadingMore(false);
  };

  const retryLoad = async () => {
    setStatus("loading");
    const ok = await loadHead();
    setStatus(ok ? "ready" : "error");
  };

  const requireLogin = () => {
    router.push("/(auth)/login");
  };

  // Rows report their offset within their own parent, and a reply's absolute
  // position is its parent's plus its own, so the deep-scroll target can be
  // turned into a scroll offset without measuring the whole tree at once.
  const rowOffsets = useRef(new Map<string, number>());
  const [rowsVersion, setRowsVersion] = useState(0);
  const reportRowOffset = useCallback((commentId: string, y: number) => {
    const current = rowOffsets.current.get(commentId);
    if (current === y) {
      return;
    }
    rowOffsets.current.set(commentId, y);
    // The tree reads offsets from the module registry, so a new offset means a
    // deep-scroll target may now resolve that it could not before.
    rowOffsetRegistry.set(commentId, y);
    setRowsVersion((value) => value + 1);
  }, []);

  // Deep scroll: rows land their offsets asynchronously, so the target is
  // resolved from an effect that re-runs as the tree grows. Resolving to null
  // tells the surface the eddie is not in this thread (paged out, or deleted),
  // which is what stops a scroll to a guessed position.
  useEffect(() => {
    if (!scrollToCommentId || status !== "ready") {
      return;
    }
    const y = offsetWithin(buildEddieTree(comments), scrollToCommentId);
    onCommentOffset?.(scrollToCommentId, y ?? 0);
    if (y === null) {
      // The comment id is unique on its own, so this diagnostic does not need
      // the post id, and leaving it out keeps the dependency list honest.
      logWarn("eddies.scroll_target_missing", {
        commentId: scrollToCommentId,
      });
    }
    // rowsVersion is the trigger and is deliberately not read in the body: it
    // ticks whenever a row lands its offset, which is exactly the moment the
    // target may start resolving. The compiler cannot infer that, so it reads
    // as an extra dependency.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [comments, onCommentOffset, rowsVersion, scrollToCommentId, status]);

  const handlers: RowHandlers = {
    restricted: Boolean(restriction),
    onDelete: (commentId) => setDeleteTarget(commentId),
    onLayoutRow: reportRowOffset,
    onMore: (commentId, anchor) => setMenu({ anchor, commentId }),
    onOpenAuthor: (username) => {
      if (!viewerId) {
        requireLogin();
        return;
      }
      router.push(`/users/${username}` as "/");
    },
    onReply: (node) => {
      if (!viewerId) {
        requireLogin();
        return;
      }
      if (isPage) {
        setReplyingTo({
          commentId: node.comment.id,
          postId,
          preview: (node.comment.content ?? "").slice(0, 140),
          username: node.comment.user?.username ?? "unknown",
        });
        return;
      }
      setInlineReplyFor((current) =>
        current === node.comment.id ? null : node.comment.id
      );
    },
    onRequireLogin: requireLogin,
  };

  const confirmDelete = async () => {
    if (!deleteTarget) {
      return;
    }
    setDeleting(true);
    try {
      await deleteEddie(deleteTarget, postId);
      setComments((current) => withDeletedEddie(current, deleteTarget));
      setDeleteTarget(null);
      // Web's useDeleteCommentMutation success toast.
      toast({
        description: "Your eddie is gone",
        icon: <MessageCircleX color={theme.inputText} />,
        title: "Eddie Deleted",
      });
    } catch (error) {
      logError("eddies.delete_failed", error);
      toast({
        description: "Couldn't delete that eddie, try again?",
        title: "Delete Failed",
        variant: "destructive",
      });
    }
    setDeleting(false);
  };

  const pending = usePendingEddies(viewerId, postId, comments);
  const tree = buildEddieTree(comments);
  const clamped = !pagesInPlace && hasMore && tree.length > 0;

  let moreControl: React.ReactNode = null;
  if (hasMore && status === "ready") {
    moreControl = pagesInPlace ? (
      <Pressable
        accessibilityRole="button"
        disabled={loadingMore}
        onPress={() => {
          void loadMore();
        }}
        style={styles.previousLink}
      >
        {loadingMore ? (
          <ActivityIndicator color={theme.dividerText} size={14} />
        ) : (
          <Text style={[styles.previousText, { color: theme.dividerText }]}>
            Load previous eddies
          </Text>
        )}
      </Pressable>
    ) : (
      <View style={styles.moreWrap}>
        <Pressable
          accessibilityLabel="Show more eddies"
          accessibilityRole="button"
          // Full id: truncated prefixes 404 when they match more than one post.
          onPress={() => router.push(`/posts/${postId}` as "/")}
        >
          {({ pressed }) => (
            <Gradient3D
              colors={ORANGE_GRADIENT}
              shadows={LOGIN_BUTTON_SHADOWS}
              style={[styles.morePill, pressed && styles.pressed]}
            >
              <Text style={styles.moreText}>Show more eddies</Text>
            </Gradient3D>
          )}
        </Pressable>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.section,
        { borderTopColor: theme.cardBorder, marginTop: tight ? 8 : 16 },
        isReels && styles.sectionReels,
      ]}
    >
      {restriction ? (
        <Text style={{ color: theme.dividerText, paddingVertical: 10 }}>
          {restriction}
        </Text>
      ) : null}
      {!restriction && !isPage && (
        <EddieComposer postId={postId} reels={isReels} />
      )}
      {pending.map(([scope, draft]) => (
        <View key={scope} style={styles.attachment}>
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.previousText, { color: theme.dividerText }]}
          >
            {draft.parentId ? "You · Sending reply…" : "You · Sending…"}
          </Text>
          {draft.content ? (
            <Text style={{ color: theme.inputText }}>{draft.content}</Text>
          ) : null}
          <Image
            accessibilityLabel="Sending Eddie attachment"
            contentFit="contain"
            source={{ uri: draft.preview }}
            style={styles.attachmentImage}
          />
        </View>
      ))}
      {pagesInPlace ? moreControl : null}
      {status === "loading" ? (
        <View style={styles.skeletonList}>
          <EddieSkeleton />
          <EddieSkeleton />
          <EddieSkeleton />
        </View>
      ) : null}
      {status === "error" ? (
        <FeedErrorState
          message="Couldn't load eddies. Please try again."
          onRetry={() => {
            void retryLoad();
          }}
        />
      ) : null}
      {status === "ready" && tree.length === 0 && pending.length === 0 ? (
        <View style={styles.stateWrap}>
          <Image
            contentFit="contain"
            source={noCommentsImage}
            style={styles.emptyArt}
          />
          <Text style={[styles.stateText, { color: theme.dividerText }]}>
            No eddie yet.
          </Text>
        </View>
      ) : null}
      <View style={[styles.listWrap, clamped && styles.listClamped]}>
        {tree.map((node, index) => (
          <View
            key={node.comment.id}
            style={[
              index > 0 && styles.divider,
              index > 0 && { borderTopColor: theme.cardBorder },
            ]}
          >
            <EddieRow
              apiBase={apiBase}
              handlers={handlers}
              inlineReplyFor={inlineReplyFor}
              isLast={false}
              node={node}
              onCloseInlineReply={() => setInlineReplyFor(null)}
              postId={postId}
              viewerId={viewerId}
            />
          </View>
        ))}
        {clamped ? (
          <LinearGradient
            colors={["rgba(0, 0, 0, 0)", theme.containerBg]}
            end={{ x: 0.5, y: 1 }}
            pointerEvents="none"
            start={{ x: 0.5, y: 0 }}
            style={styles.fade}
          />
        ) : null}
      </View>
      {pagesInPlace ? null : moreControl}
      <MoreMenu
        anchor={menu?.anchor ?? null}
        entries={menu ? DELETE_ENTRY : []}
        onAction={(action) => {
          if (action.type === "delete" && menu) {
            handlers.onDelete(menu.commentId);
          }
        }}
        onClose={() => setMenu(null)}
      />
      <DeleteEddieDialog
        deleting={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          void confirmDelete();
        }}
        open={deleteTarget !== null}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  attachment: {
    borderRadius: 8,
    marginTop: 8,
    maxWidth: 384,
    overflow: "hidden",
    width: "100%",
  },
  attachmentImage: {
    borderRadius: 8,
    height: 288,
    width: "100%",
  },
  commentActions: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
    marginTop: 4,
  },
  commentBio: {
    marginTop: 4,
  },
  commentDate: {
    flexShrink: 0,
    fontFamily: "SofiaProReg",
    fontSize: 14,
  },
  commentHandle: {
    flexShrink: 1,
    fontFamily: "SofiaProReg",
    fontSize: 14,
    minWidth: 0,
  },
  commentHead: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 6,
    minWidth: 0,
  },
  commentHeadRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
  },
  commentName: {
    flexShrink: 1,
    fontFamily: "SofiaProBold",
    fontSize: 14,
    minWidth: 0,
  },
  deletedBody: {
    fontFamily: "SofiaProReg",
    fontSize: 15,
    fontStyle: "italic",
    marginTop: 4,
  },
  deletedLabel: {
    flexShrink: 0,
    fontFamily: "SofiaProMed",
    fontSize: 12,
  },
  divider: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  emptyArt: {
    height: 160,
    width: "100%",
  },
  // Shared with external-discussion.tsx through eddieThreadStyles.
  errorArt: {
    height: 80,
    opacity: 0.7,
    width: 80,
  },
  fade: {
    bottom: 0,
    height: 72,
    left: 0,
    position: "absolute",
    right: 0,
  },
  listClamped: {
    maxHeight: 480,
    overflow: "hidden",
  },
  listWrap: {
    position: "relative",
  },
  morePill: {
    height: 32,
    paddingHorizontal: 16,
  },
  moreText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 12,
  },
  moreWrap: {
    alignItems: "center",
    marginTop: 10,
  },
  pressed: {
    transform: [{ translateY: 1 }],
  },
  previousLink: {
    alignItems: "center",
    paddingVertical: 10,
  },
  previousText: {
    fontFamily: "SofiaProMed",
    fontSize: 13,
    textDecorationLine: "underline",
  },
  replyBtn: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  replyComposer: {
    paddingLeft: REPLY_INDENT + COMMENT_INSET,
    paddingRight: COMMENT_INSET,
    paddingTop: COMMENT_TOP,
    position: "relative",
  },
  replyText: {
    fontFamily: "SofiaProMed",
    fontSize: 12,
  },
  retryText: {
    fontFamily: "SofiaProMed",
    fontSize: 13,
    marginTop: 8,
    textDecorationLine: "underline",
  },
  section: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  sectionReels: {
    borderTopWidth: 0,
  },
  skeletonAvatar: {
    borderRadius: 12,
    height: 40,
    width: 40,
  },
  skeletonBar: {
    borderRadius: 4,
    height: 12,
  },
  skeletonBody: {
    flex: 1,
    gap: 8,
  },
  skeletonList: {
    gap: 16,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  skeletonRow: {
    flexDirection: "row",
    gap: 12,
  },
  stateText: {
    fontFamily: "SofiaProReg",
    fontSize: 13,
    marginTop: 12,
    textAlign: "center",
  },
  stateWrap: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 32,
  },
});

export { styles as eddieThreadStyles };
