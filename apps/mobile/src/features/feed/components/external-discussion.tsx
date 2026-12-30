// The asocialmedia discussion on a Bluesky post: composer, eddie tree,
// "Load more eddies", and the own-eddie delete flow. Native twin of web's
// protocols/external-discussion.tsx, shared by feed cards, post details and
// Gusts. Readers can retry replies independently of the source.
import type { ExternalPost } from "@asm/protocols/contracts";
import type { ExternalComment } from "@asm/protocols/discovery";
import { randomUUID } from "expo-crypto";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { SendHorizontal } from "lucide-react-native";
import { useRef, useState } from "react";
import type { RefObject } from "react";
import type { TextInputInstance } from "react-native";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import noCommentsImage from "@/assets/images/nocomments.png";
import { UserAvatar } from "@/components/avatar/user-avatar";
import { PageBoundary } from "@/components/feedback/page-boundary";
import { reelsInput } from "@/components/media/gif-picker";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { btnGray, premiumInput, themeText } from "@/components/surface/recipes";
import { useSessionContext } from "@/features/auth/state/session";
import { DeleteEddieDialog } from "@/features/eddies/components/delete-eddie-dialog";
import {
  DELETE_ENTRY,
  EddieRow,
  eddieThreadStyles,
} from "@/features/eddies/components/eddie-thread";
import type { RowHandlers } from "@/features/eddies/components/eddie-thread";
import { EddieThreadSkeleton } from "@/features/eddies/components/eddie-thread-skeleton";
import { buildEddieTree } from "@/features/eddies/lib/eddie-tree";
import { authorProfileRoute } from "@/features/profile/lib/author-profile-route";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { externalCommentsToFeed } from "../lib/external-comments";
import type { VoteInfo } from "../lib/feed-api";
import { useExternalInteractions } from "../state/use-external-interactions";
import { MastodonRepliesHeader } from "./mastodon-replies-header";
import { MoreMenu } from "./more-menu";
import type { MenuAnchor } from "./more-menu";
import { PostReadNotice } from "./post-read-notice";

const noop = () => {
  // Row layout offsets only matter for deep scroll, which this thread lacks.
};

export interface ExternalDiscussionProps {
  onVoteConfirmed?: (commentId: string, vote: VoteInfo) => void;
  asm: ExternalPost["asm"] | undefined;
  comments: readonly ExternalComment[];
  partial?: boolean;
  hasMore: boolean;
  // The page scrolls the composer into view before focusing it.
  inputRef?: RefObject<TextInputInstance | null>;
  loadingMore: boolean;
  pageFailed?: boolean;
  onChanged: () => Promise<void>;
  onLoadMore: () => void;
  onReply?: () => void;
  onRetry?: () => void;
  status?: "error" | "loading" | "ready";
  uri: string;
  // "reels" is the gust drawer: the reels-input field and no top border.
  variant?: "page" | "reels" | "feed";
}

export function ExternalDiscussion(props: ExternalDiscussionProps) {
  const { asm, uri } = props;
  const interaction = useExternalInteractions({ asm, id: uri });
  return (
    <DiscussionView
      {...props}
      pending={interaction.pending}
      create={(content, requestId, parentId) =>
        interaction.mutate({
          action: "comment",
          content,
          requestId,
          uri,
          ...(parentId ? { parentId } : {}),
        })
      }
      remove={(commentId) =>
        interaction.mutate({ action: "delete_comment", commentId, uri })
      }
    />
  );
}

export function DiscussionView({
  onVoteConfirmed,
  create,
  remove,
  pending,
  maxLength = 1500,
  comments,
  partial,
  hasMore,
  inputRef,
  loadingMore,
  pageFailed = false,
  onChanged,
  onLoadMore,
  onReply,
  onRetry,
  status = "ready",
  uri,
  variant = "page",
}: Omit<ExternalDiscussionProps, "asm"> & {
  pending: boolean;
  create: (
    content: string,
    requestId: string,
    parentId?: string
  ) => Promise<boolean>;
  remove: (id: string) => Promise<boolean>;
  maxLength?: number;
}) {
  const { user } = useSessionContext();
  const { theme, isDark } = useAppTheme();
  const router = useRouter();
  const apiBase = getApiBaseUrl();
  const textStyle = themeText(isDark);
  const [focused, setFocused] = useState(false);
  const input = premiumInput(isDark, focused);
  const reelsField = reelsInput(isDark);
  const isReels = variant === "reels";
  const localInputRef = useRef<TextInputInstance>(null);
  const composerRef = inputRef ?? localInputRef;
  const [content, setContent] = useState("");
  const requestId = useRef(randomUUID());
  const [parent, setParent] = useState<{ id: string; username: string } | null>(
    null
  );

  const [menu, setMenu] = useState<{
    anchor: MenuAnchor;
    commentId: string;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const upstream = comments.filter(
    (comment) => comment.source === "mastodon"
  ).length;
  const tree = buildEddieTree(externalCommentsToFeed(comments));
  // Expand whole threads in small batches inside a recycled feed row.
  const [threadLimit, setThreadLimit] = useState(3);
  const buffered = variant === "feed" && tree.length > threadLimit;
  const visible = buffered ? tree.slice(0, threadLimit) : tree;

  const submit = async () => {
    if (await create(content, requestId.current, parent?.id)) {
      setParent(null);
      setContent("");
      requestId.current = randomUUID();
      await onChanged();
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) {
      return;
    }
    setDeleting(true);
    try {
      if (await remove(deleteTarget)) {
        setDeleteTarget(null);
        await onChanged();
      }
    } catch {
      // Best-effort
    }
    setDeleting(false);
  };

  const handlers: RowHandlers = {
    onVoteConfirmed,
    onDelete: (commentId) => setDeleteTarget(commentId),
    onLayoutRow: noop,
    onMore: (commentId, anchor) => setMenu({ anchor, commentId }),
    onOpenAuthor: (username, actor) => {
      router.push(authorProfileRoute(username, actor));
    },
    allowLocalReply: uri.startsWith("https://"),
    onReply: (node) => {
      if (!user) {
        router.push("/(auth)/login");
        return;
      }
      if (
        !uri.startsWith("https://") ||
        pending ||
        !node.comment.user?.username
      ) {
        return;
      }
      setParent({ id: node.comment.id, username: node.comment.user.username });
      requestId.current = randomUUID();
      onReply?.();
      composerRef.current?.focus();
    },
    onRequireLogin: () => {
      router.push("/(auth)/login");
    },
  };

  const fieldSurface = isReels
    ? {
        backgroundColor: reelsField.background,
        borderColor: reelsField.border,
        borderWidth: 1,
        boxShadow: focused
          ? `${reelsField.shadows}, 0 0 0 3px rgba(255, 149, 0, 0.18)`
          : reelsField.shadows,
      }
    : { backgroundColor: input.background, boxShadow: input.shadows };

  return (
    <View
      style={[
        eddieThreadStyles.section,
        {
          borderTopColor: theme.cardBorder,
          borderTopWidth: StyleSheet.hairlineWidth,
          marginTop: 0,
        },
        isReels && eddieThreadStyles.sectionReels,
      ]}
    >
      {status !== "loading" &&
        (user ? (
          <View style={[styles.composer, isReels && styles.composerReels]}>
            <UserAvatar
              size={34}
              url={user.image}
              username={user.username}
              userId={user.id}
            />
            <View style={[styles.inputShell, fieldSurface]}>
              {parent && (
                <View style={styles.replyBanner}>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.replyBannerText,
                      { color: theme.dividerText },
                    ]}
                  >
                    Replying to @{parent.username}
                  </Text>
                  <Pressable
                    accessibilityLabel="Cancel reply"
                    accessibilityRole="button"
                    disabled={pending}
                    hitSlop={6}
                    onPress={() => {
                      setParent(null);
                      requestId.current = randomUUID();
                    }}
                  >
                    {({ pressed }) => {
                      const gray =
                        btnGray(isDark)[pressed ? "pressed" : "resting"];
                      return (
                        <Gradient3D
                          colors={gray.colors}
                          radius={9999}
                          shadows={gray.shadows}
                          style={[
                            styles.cancelReplyPill,
                            pressed && { transform: [{ translateY: 1 }] },
                          ]}
                        >
                          <Text
                            style={[
                              styles.cancelReplyText,
                              { color: gray.text },
                            ]}
                          >
                            Cancel
                          </Text>
                        </Gradient3D>
                      );
                    }}
                  </Pressable>
                </View>
              )}
              <TextInput
                underlineColorAndroid="transparent"
                editable={!pending}
                accessibilityLabel="Write an eddy"
                maxLength={maxLength}
                multiline
                onBlur={() => setFocused(false)}
                onChangeText={(text) => {
                  setContent(text);
                  requestId.current = randomUUID();
                }}
                onFocus={() => setFocused(true)}
                placeholder="Write an eddy…"
                placeholderTextColor={theme.dividerText}
                ref={composerRef}
                style={[styles.field, { color: textStyle.foreground }]}
                value={content}
              />
              <View style={styles.submit}>
                <Text
                  style={{
                    color: theme.dividerText,
                    fontFamily: "SofiaProReg",
                    fontSize: 12,
                  }}
                >
                  {focused || content.length
                    ? `${content.length}/${maxLength}`
                    : ""}
                </Text>
                <SettingsButton
                  size="sm"
                  leadingIcon={SendHorizontal}
                  loading={pending}
                  disabled={pending || !content.trim()}
                  label={pending ? "Posting…" : "Post eddy"}
                  onPress={() => {
                    void submit();
                  }}
                />
              </View>
            </View>
          </View>
        ) : (
          <View
            className="mx-4 my-3 flex-row items-center justify-between gap-2 rounded-xl px-3 py-2.5"
            style={{
              backgroundColor: theme.cardBg,
              borderColor: theme.cardBorder,
              borderWidth: 1,
              boxShadow: isDark
                ? "inset 0 0 0 1px rgba(255,255,255,0.06), inset 0 1px 2px rgba(255,255,255,0.06), inset 0 -2px 4px rgba(0,0,0,0.05), 0 1px 3px rgba(0,0,0,0.06)"
                : "inset 0 0 0 1px rgba(255,255,255,0.7), inset 0 1px 2px rgba(255,255,255,0.9), inset 0 -2px 4px rgba(0,0,0,0.03), 0 1px 3px rgba(0,0,0,0.06)",
            }}
          >
            <Text
              className="flex-1 text-sm"
              style={{
                color: theme.dividerText,
                fontFamily: "SofiaProReg",
                fontSize: 14,
                lineHeight: 20,
              }}
            >
              Log in to join the conversation
            </Text>
            <SettingsButton
              label="Log in"
              size="sm"
              tone="gray"
              onPress={() => router.push("/(auth)/login")}
            />
          </View>
        ))}

      {status === "loading" && tree.length === 0 ? (
        <EddieThreadSkeleton />
      ) : null}
      {status === "error" ? (
        <PostReadNotice
          title="Discussion unavailable"
          description="Replies couldn’t load. Try again in a moment."
          onRetry={onRetry}
        />
      ) : null}
      {status === "ready" && upstream > 0 ? (
        <MastodonRepliesHeader count={upstream} />
      ) : null}
      {status === "ready" && partial ? (
        <View style={eddieThreadStyles.stateWrap}>
          <Text
            style={[eddieThreadStyles.stateText, { color: theme.dividerText }]}
          >
            Some replies couldn’t load.
          </Text>
          {onRetry ? (
            <SettingsButton
              label="Retry replies"
              size="sm"
              tone="gray"
              onPress={onRetry}
            />
          ) : null}
        </View>
      ) : null}
      {status === "ready" && !partial && tree.length === 0 ? (
        <View style={eddieThreadStyles.stateWrap}>
          <Image
            contentFit="contain"
            source={noCommentsImage}
            style={eddieThreadStyles.emptyArt}
          />
          <Text
            style={[eddieThreadStyles.stateText, { color: theme.dividerText }]}
          >
            No eddie yet.
          </Text>
        </View>
      ) : null}

      <View style={eddieThreadStyles.listWrap}>
        {visible.map((node, index) => (
          <View key={node.comment.id}>
            {index > 0 ? (
              <View
                className={upstream > 0 ? "mx-4" : undefined}
                style={{
                  height: StyleSheet.hairlineWidth,
                  backgroundColor: theme.cardBorder,
                }}
              />
            ) : null}
            <EddieRow
              apiBase={apiBase}
              handlers={handlers}
              inlineReplyFor={null}
              isLast={index === visible.length - 1}
              node={node}
              onCloseInlineReply={noop}
              postId={uri}
              viewerId={user?.id}
            />
          </View>
        ))}
      </View>

      {loadingMore ? <EddieThreadSkeleton more /> : null}
      {variant === "page" &&
      hasMore &&
      status === "ready" &&
      !loadingMore &&
      !pageFailed ? (
        <PageBoundary onReach={onLoadMore} />
      ) : null}
      {(variant !== "page" || pageFailed) &&
      (buffered || hasMore) &&
      status === "ready" &&
      !loadingMore ? (
        <Pressable
          accessibilityLabel={pageFailed ? "Retry eddies" : "Load more eddies"}
          accessibilityRole="button"
          onPress={() => {
            if (variant === "feed") {
              setThreadLimit(visible.length + 3);
            }
            if (!buffered) {
              onLoadMore();
            }
          }}
          style={eddieThreadStyles.previousLink}
        >
          <Text
            style={[
              eddieThreadStyles.previousText,
              { color: theme.dividerText },
            ]}
          >
            {pageFailed ? "Retry eddies" : "Load more eddies"}
          </Text>
        </Pressable>
      ) : null}

      <MoreMenu
        anchor={menu?.anchor ?? null}
        entries={menu ? DELETE_ENTRY : []}
        onAction={(action) => {
          if (action.type === "delete" && menu) {
            setDeleteTarget(menu.commentId);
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
  cancelReplyPill: {
    alignItems: "center",
    height: 26,
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  cancelReplyText: {
    fontFamily: "SofiaProMed",
    fontSize: 11,
  },
  composer: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  composerReels: { paddingHorizontal: 0, paddingTop: 4 },
  inputShell: { flex: 1, borderRadius: 18, padding: 8 },
  replyBanner: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    justifyContent: "space-between",
    paddingHorizontal: 6,
    paddingTop: 2,
  },
  replyBannerText: {
    flex: 1,
    fontFamily: "SofiaProReg",
    fontSize: 12,
    minWidth: 0,
  },
  field: {
    fontFamily: "SofiaProReg",
    minHeight: 42,
    maxHeight: 140,
    fontSize: 15,
    paddingHorizontal: 6,
    paddingVertical: 5,
    textAlignVertical: "top",
  },
  signIn: { fontFamily: "SofiaProMed", fontSize: 14 },
  submit: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: 6,
  },
});
