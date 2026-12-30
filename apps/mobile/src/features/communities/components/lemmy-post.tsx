import { lemmyLink } from "@asm/protocols/contracts";
import type {
  LemmyComment,
  LemmyPost,
  LemmyReplyNode,
} from "@asm/protocols/contracts";
import { useRouter } from "expo-router";
import {
  ExternalLink,
  MessageCircle,
  Share2,
  ArrowUp,
} from "lucide-react-native";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { useSessionContext } from "@/features/auth/state/session";
import { useComposerStore } from "@/features/composer/state/composer-store";
import { EddieRowLayout } from "@/features/eddies/components/eddie-row-layout";
import { COMMENT_AVATAR_SIZE } from "@/features/eddies/lib/eddie-rail";
import { postCardStyles as styles } from "@/features/feed/components/post-card";
import { PostLinkEmbeds } from "@/features/feed/components/post-link-embeds";
import { formatRelativeDate } from "@/features/feed/lib/feed-types";
import { linkFallbackLabel } from "@/features/feed/lib/link-embeds";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import type { useLemmyViewer } from "../state/use-lemmy";
import { useScopedLemmy } from "../state/use-lemmy";
import { LemmyImage, LemmyText } from "./lemmy-content";

function Byline({ item }: { item: LemmyComment | LemmyPost }) {
  const { theme } = useAppTheme();
  return (
    <View style={styles.headerLeft}>
      <View style={styles.authorIdentity}>
        <Text
          style={[styles.name, { color: theme.inputText }]}
          numberOfLines={1}
        >
          {item.author}
        </Text>
      </View>
      <Text style={[styles.dot, { color: theme.dividerText }]}>·</Text>
      <Text style={[styles.date, { color: theme.dividerText }]}>
        {formatRelativeDate(item.published)}
      </Text>
    </View>
  );
}

function AuthorAvatar({ author, size }: { author: string; size: number }) {
  const { isDark } = useAppTheme();
  const hue = [...author].reduce(
    (value, letter) => (value * 31 + (letter.codePointAt(0) ?? 0)) % 360,
    0
  );
  return (
    <View
      className="items-center justify-center rounded-xl"
      style={{
        backgroundColor: `hsl(${hue}, 32%, ${isDark ? 23 : 91}%)`,
        width: size,
        height: size,
      }}
    >
      <Text
        className="font-sofiaProSoftBold text-base"
        style={{ color: `hsl(${hue}, 66%, ${isDark ? 83 : 29}%)` }}
      >
        {[...author.replace(/^@/u, "")][0]?.toUpperCase() ?? "?"}
      </Text>
    </View>
  );
}

function LinkPreview({ post }: { post: LemmyPost }) {
  const link = post.url && lemmyLink(post.url);
  if (!link) {
    return null;
  }
  // The preview's only media is the authenticated LemmyImage above it.
  return (
    <PostLinkEmbeds
      apiBase={getApiBaseUrl()}
      embeds={[
        {
          type: "link",
          url: link,
          title: post.linkTitle || linkFallbackLabel(link),
          description: post.linkDescription,
        },
      ]}
      siteIconUrl={null}
    />
  );
}

interface PreviewContext {
  viewer: ReturnType<typeof useLemmyViewer>;
  visible: boolean;
}

function CommentPreviews({
  post,
  viewer,
  visible,
  mature,
  openDiscussion,
}: PreviewContext & {
  post: LemmyPost;
  mature: boolean;
  openDiscussion: () => void;
}) {
  const { theme } = useAppTheme();
  // Retain an already visible row until FlatList recycles it. Dropping previews
  // on scroll would shorten the list and continually retrigger viewability.
  const [started, setStarted] = useState(visible);
  if (visible && !started) {
    setStarted(true);
  }
  const { data } = useScopedLemmy(
    viewer,
    { kind: "preview", post: post.ref },
    started && (!mature || viewer.explicit)
  );
  if (
    !data ||
    !("postId" in data) ||
    data.postId !== post.id ||
    typeof data.nsfw !== "boolean" ||
    !Array.isArray(data.comments) ||
    (data.nsfw && (!viewer.explicit || !mature))
  ) {
    return null;
  }
  const rows = data.comments
    .filter(
      (comment) =>
        comment?.depth === 0 &&
        typeof comment.author === "string" &&
        typeof comment.body === "string" &&
        comment.body.trim()
    )
    .slice(0, 2);
  if (!rows.length) {
    return null;
  }
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityHint="Open the full discussion"
      className="mt-1 gap-2.5 rounded-2xl px-3.5 py-3 active:opacity-80"
      style={{ backgroundColor: theme.backgroundAlt }}
      onPress={openDiscussion}
    >
      {rows.map((comment) => (
        <View key={comment.id} className="gap-0.5">
          <Text
            numberOfLines={1}
            className="font-sofiaProSoftBold text-xs"
            style={{ color: theme.inputText }}
          >
            {comment.author}
          </Text>
          <Text
            numberOfLines={2}
            className="font-sofiaProSoft text-[13px] leading-[18px]"
            style={{ color: theme.dividerText }}
          >
            {comment.body}
          </Text>
        </View>
      ))}
    </Pressable>
  );
}

export function LemmyPostCard({
  post,
  matureCommunity,
  preview,
  detail = false,
}: {
  post: LemmyPost;
  matureCommunity: boolean;
  detail?: boolean;
  preview?: PreviewContext;
}) {
  const { theme } = useAppTheme();
  const router = useRouter();
  const original = lemmyLink(post.id);
  const { user } = useSessionContext();
  const explicit = post.nsfw || matureCommunity;
  const muted = { color: theme.dividerText };
  const identity = (
    <View style={[styles.mainRow, { alignItems: "center" }]}>
      <View style={styles.rail}>
        <AuthorAvatar author={post.author} size={36} />
      </View>
      <View style={styles.content}>
        <View style={styles.headerRow}>
          <Byline item={post} />
          {original ? (
            <IconButton3D
              accessibilityLabel="Open original post"
              icon={ExternalLink}
              size={30}
              iconSize={15}
              onPress={() => {
                void openExternalUrl(original);
              }}
            />
          ) : null}
        </View>
        {explicit ? <Text style={[styles.handle, muted]}>18+</Text> : null}
      </View>
    </View>
  );

  const openDiscussion = () =>
    router.push({
      pathname: "/communities/lemmy",
      params: { post: post.ref },
    });
  const content = (
    <>
      {identity}
      <View className="mt-3 gap-2.5">
        <Text
          className={
            detail
              ? "font-sofiaProSoftBold text-xl"
              : "font-sofiaProSoftBold text-lg leading-[23px]"
          }
          style={{ color: theme.inputText }}
          selectable={detail}
        >
          {post.title}
        </Text>
        {post.body ? <LemmyText text={post.body} preview={!detail} /> : null}
        {post.image && (detail || !explicit) ? (
          <LemmyImage
            path={post.image}
            explicit={explicit}
            label={post.title}
            contain={detail}
            style={{
              width: "100%",
              height: detail ? 280 : 180,
              borderRadius: 12,
            }}
          />
        ) : null}
      </View>
    </>
  );
  const counts = (
    <View className="min-h-10 flex-row flex-wrap content-center items-center gap-x-1.5">
      <ArrowUp size={15} color={theme.dividerText} />
      <Text className="font-sofiaProSoftMed text-xs tabular-nums" style={muted}>
        {post.score.toLocaleString()} {post.score === 1 ? "point" : "points"}
      </Text>
      <View className="ml-2">
        <MessageCircle size={14} color={theme.dividerText} />
      </View>
      <Text className="font-sofiaProSoftMed text-xs tabular-nums" style={muted}>
        {post.comments.toLocaleString()}{" "}
        {post.comments === 1 ? "comment" : "comments"}
      </Text>
    </View>
  );
  return (
    <View
      style={[
        styles.card,
        {
          paddingVertical: 16,
          paddingHorizontal: 16,
          borderLeftWidth: 2,
          borderLeftColor: "#f97316",
          borderBottomWidth: 1,
          borderBottomColor: theme.cardBorder,
        },
      ]}
    >
      {detail ? (
        content
      ) : (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Open Lemmy discussion, ${post.title} by ${post.author}${explicit ? ", 18+" : ""}`}
          onPress={openDiscussion}
          style={({ pressed }) => (pressed ? styles.cardPressed : undefined)}
        >
          {content}
        </Pressable>
      )}
      <View>
        {post.url ? (
          <View className="mt-2">
            <LinkPreview post={post} />
          </View>
        ) : null}
        <View className="mt-1 flex-row flex-wrap items-center justify-between gap-x-2">
          {detail ? (
            counts
          ) : (
            <Pressable
              accessibilityRole="link"
              onPress={openDiscussion}
              hitSlop={6}
            >
              {counts}
            </Pressable>
          )}
          {user && original && !explicit ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Share to feed"
              className="min-h-10 flex-row items-center gap-1.5 active:opacity-70"
              onPress={() =>
                useComposerStore
                  .getState()
                  .openWithContext({ kind: "lemmy", url: original })
              }
            >
              <Share2 color={theme.dividerText} size={15} />
              <Text
                className="font-sofiaProSoftMed text-xs"
                style={{ color: theme.inputText }}
              >
                Share to feed
              </Text>
            </Pressable>
          ) : null}
        </View>
        {!detail && preview && post.comments > 0 ? (
          <CommentPreviews
            key={`${preview.viewer.scope}:${post.id}`}
            {...preview}
            post={post}
            mature={explicit}
            openDiscussion={openDiscussion}
          />
        ) : null}
      </View>
    </View>
  );
}

export function LemmyReply({
  node,
  isLast,
}: {
  node: LemmyReplyNode;
  isLast: boolean;
}) {
  const { theme } = useAppTheme();
  const { comment, replies } = node;
  return (
    <EddieRowLayout
      id={comment.id}
      depth={comment.depth}
      isLast={isLast}
      hasReplies={replies.length > 0}
      avatar={
        <AuthorAvatar author={comment.author} size={COMMENT_AVATAR_SIZE} />
      }
      replies={replies.map((child, index) => (
        <LemmyReply
          key={child.comment.id}
          node={child}
          isLast={index === replies.length - 1}
        />
      ))}
    >
      <View style={styles.headerRow}>
        <Byline item={comment} />
      </View>
      <View className="mt-1 gap-1.5">
        <LemmyText text={comment.body} />
        <Text style={[styles.date, { color: theme.dividerText }]}>
          {comment.score.toLocaleString()} points
        </Text>
      </View>
    </EddieRowLayout>
  );
}
