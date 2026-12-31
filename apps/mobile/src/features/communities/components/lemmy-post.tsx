import { lemmyLink, lemmyMarkdown } from "@asm/protocols/contracts";
import type {
  LemmyComment,
  LemmyPost,
  LemmyReplyNode,
} from "@asm/protocols/contracts";
import { lemmyShareTarget } from "@asm/ui/lib/lemmy-share";
import { useRouter } from "expo-router";
import {
  ArrowBigUp,
  ExternalLink,
  MessageSquare,
  Repeat2,
} from "lucide-react-native";
import { useState } from "react";
import { Pressable, Text, View, useWindowDimensions } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { btnSurface, themeText } from "@/components/surface/recipes";
import { useSessionContext } from "@/features/auth/state/session";
import { useComposerStore } from "@/features/composer/state/composer-store";
import { EddieBody } from "@/features/eddies/components/eddie-body";
import { EddieRowLayout } from "@/features/eddies/components/eddie-row-layout";
import { COMMENT_AVATAR_SIZE } from "@/features/eddies/lib/eddie-rail";
import {
  CountButton,
  ShareButton,
} from "@/features/feed/components/post-actions";
import { LinkEmbedCard } from "@/features/feed/components/post-link-embeds";
import { ArticleShareSheet } from "@/features/feed/components/share-sheet";
import { formatRelativeDate } from "@/features/feed/lib/feed-types";
import { formatNumber } from "@/lib/format/format-number";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { resolveCommunityAccentColor } from "../lib/community-accents";
import type { useLemmyViewer } from "../state/use-lemmy";
import { useScopedLemmy } from "../state/use-lemmy";
import { LemmyBookmarkButton } from "./lemmy-bookmark-button";
import { LemmyImage, LemmyText } from "./lemmy-content";

function points(score: number) {
  return `${formatNumber(score)} ${score === 1 ? "point" : "points"}`;
}

function Byline({ item }: { item: LemmyComment | LemmyPost }) {
  const { isDark } = useAppTheme();
  const { foreground, muted } = themeText(isDark);
  return (
    <View className="min-w-0 flex-row items-center gap-[6px]">
      <Text
        className="font-sofiaProSoftBold shrink text-[12px] leading-[16px] sm:text-[14px]"
        style={{ color: foreground }}
        numberOfLines={1}
      >
        {item.author}
      </Text>
      <Text
        className="font-sofiaProSoft text-[12px] sm:text-[14px]"
        style={{ color: muted }}
      >
        ·
      </Text>
      <Text
        className="font-sofiaProSoft text-[12px] sm:text-[14px]"
        style={{ color: muted }}
      >
        {formatRelativeDate(item.published)}
      </Text>
    </View>
  );
}

function PostPreview({
  post,
  explicit,
  detail,
}: {
  post: LemmyPost;
  explicit: boolean;
  detail: boolean;
}) {
  const { height } = useWindowDimensions();
  const { theme } = useAppTheme();
  const link = post.url && lemmyLink(post.url);
  const image = post.image && (detail || !explicit) ? post.image : null;
  if (!link) {
    return image ? (
      <LemmyImage
        path={image}
        explicit={explicit}
        label={post.title}
        contain
        style={{
          width: "100%",
          aspectRatio: 8 / 5,
          maxHeight: height * 0.6,
          borderRadius: 12,
          backgroundColor: theme.cardBg,
        }}
      />
    ) : null;
  }
  // Keep viewer-aware media on the authenticated Lemmy proxy inside the shared card.
  return (
    <LinkEmbedCard
      apiBase={getApiBaseUrl()}
      embed={{
        type: "link",
        url: link,
        title: post.linkTitle?.trim() || post.title,
        description: post.linkDescription,
      }}
      hero={
        image ? (
          <LemmyImage
            path={image}
            explicit={explicit}
            label={post.title}
            style={{ width: "100%", aspectRatio: 16 / 9 }}
          />
        ) : null
      }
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
      className="gap-[10px] border-t pt-[12px] active:opacity-80"
      style={{ borderTopColor: theme.cardBorder }}
      onPress={openDiscussion}
    >
      <Text
        className="font-sofiaProSoftBold text-[12px]"
        style={{ color: theme.dividerText }}
      >
        Top comments
      </Text>
      {rows.map((comment) => (
        <View
          key={comment.id}
          className="min-w-0 flex-row items-start gap-[8px]"
        >
          <UserAvatar seed={comment.author} url={null} size={24} />
          <View className="min-w-0 flex-1 gap-[2px]">
            <View className="flex-row items-center gap-[6px]">
              <Text
                numberOfLines={1}
                className="font-sofiaProSoftBold shrink text-[12px]"
                style={{ color: theme.inputText }}
              >
                {comment.author}
              </Text>
              <Text
                className="font-sofiaProSoft text-[12px] tabular-nums"
                style={{ color: theme.dividerText }}
              >
                · {points(comment.score)}
              </Text>
            </View>
            <Text
              numberOfLines={2}
              className="font-sofiaProSoft text-[13px] leading-[20px] opacity-90"
              style={{ color: theme.inputText }}
            >
              {comment.body}
            </Text>
          </View>
        </View>
      ))}
    </Pressable>
  );
}

function LemmyPostActions({
  post,
  communityHandle,
  explicit,
  onDiscussion,
}: {
  post: LemmyPost;
  explicit: boolean;
  communityHandle?: string;
  onDiscussion?: () => void;
}) {
  const { user } = useSessionContext();
  const { theme, isDark } = useAppTheme();
  const original = lemmyLink(post.id);
  const [sharing, setSharing] = useState(false);
  const muted = theme.dividerText;
  const surface = btnSurface(isDark).resting;
  return (
    <View className="-mx-[4px] flex-row items-center justify-between">
      <View className="flex-row items-center gap-[12px]">
        <Pressable
          disabled
          accessibilityRole="button"
          accessibilityState={{ disabled: true }}
          accessibilityLabel={`Lemmy score, ${points(post.score)}`}
          className="flex-row items-center gap-[6px] pl-[4px]"
        >
          <Gradient3D
            colors={surface.colors}
            shadows={surface.shadows}
            style={{ width: 28, height: 28 }}
          >
            <ArrowBigUp color={muted} size={17} />
          </Gradient3D>
          <Text
            className="font-sofiaProSoftMed text-[12px] tabular-nums"
            style={{ color: muted }}
          >
            {formatNumber(post.score)}
          </Text>
        </Pressable>
        {onDiscussion ? (
          <CountButton
            count={post.comments}
            icon={
              <MessageSquare
                size={16}
                color={muted}
                fill={post.comments ? muted : "none"}
              />
            }
            label={`${formatNumber(post.comments)} ${post.comments === 1 ? "comment" : "comments"}`}
            onPress={onDiscussion}
          />
        ) : null}
      </View>
      <View className="flex-row items-center gap-[12px]">
        {original && !explicit ? (
          <>
            {user ? (
              <Pressable
                accessibilityLabel="Post on asocialmedia"
                accessibilityRole="button"
                className="size-[28px] items-center justify-center active:opacity-70"
                hitSlop={6}
                onPress={() =>
                  useComposerStore.getState().openWithContext({
                    kind: "lemmy",
                    source: lemmyShareTarget(post, original, communityHandle),
                  })
                }
              >
                <Repeat2 color={muted} size={17} />
              </Pressable>
            ) : null}
            <ShareButton label="Share" onPress={() => setSharing(true)} />
            {sharing ? (
              <ArticleShareSheet
                article={{
                  url: original,
                  caption: post.title,
                  publisher: "Lemmy",
                }}
                onClose={() => setSharing(false)}
              />
            ) : null}
          </>
        ) : null}
        {original ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`Open on ${new URL(original).hostname}`}
            className="size-[28px] items-center justify-center active:opacity-70"
            hitSlop={6}
            onPress={() => {
              void openExternalUrl(original);
            }}
          >
            <ExternalLink color={muted} size={16} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export function LemmyPostCard({
  post,
  communityHandle,
  matureCommunity,
  preview,
  detail = false,
}: {
  post: LemmyPost;
  communityHandle?: string;
  matureCommunity: boolean;
  detail?: boolean;
  preview?: PreviewContext;
}) {
  const { theme, isDark } = useAppTheme();
  const { width } = useWindowDimensions();
  const { foreground } = themeText(isDark);
  const router = useRouter();
  const explicit = post.nsfw || matureCommunity;
  const openDiscussion = () =>
    router.push({
      pathname: "/communities/lemmy",
      params: { post: post.ref },
    });
  return (
    <View
      className="flex-row items-start gap-[12px] p-[16px]"
      style={{
        backgroundColor: theme.backgroundAlt,
        borderColor: theme.cardBorder,
        borderWidth: detail ? 0 : 1,
      }}
    >
      <View
        pointerEvents="none"
        className="absolute inset-y-0 left-0 w-[2px]"
        style={{
          backgroundColor: resolveCommunityAccentColor("ember", isDark),
        }}
      />
      <UserAvatar seed={post.author} url={null} size={width >= 640 ? 40 : 36} />
      <View className="min-w-0 flex-1 gap-[10px]">
        <View className="-mt-[6px] -mr-[4px] -mb-[4px] flex-row items-center gap-[8px]">
          <View className="min-w-0 flex-1">
            <Byline item={post} />
          </View>
          <LemmyBookmarkButton post={post} />
        </View>
        {detail ? (
          <Text
            accessibilityRole="header"
            className="font-sofiaProSoftBold text-[20px] leading-[25px] sm:text-[24px] sm:leading-[30px]"
            style={{ color: foreground }}
            selectable
          >
            {post.title}
          </Text>
        ) : (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`Open Lemmy discussion, ${post.title} by ${post.author}${explicit ? ", 18+" : ""}`}
            onPress={openDiscussion}
            className="gap-[4px] active:opacity-70"
          >
            <Text
              className="font-sofiaProSoftBold text-[16px] leading-[22px] sm:text-[18px] sm:leading-[25px]"
              style={{ color: foreground }}
            >
              {post.title}
            </Text>
            {post.body ? (
              <Text
                className="font-sofiaProSoft text-[14px] leading-[23px] sm:text-[15px]"
                style={{ color: foreground }}
                numberOfLines={3}
              >
                {lemmyMarkdown(post.body.slice(0, 800))
                  .map((span) => span.text)
                  .join("")}
              </Text>
            ) : null}
          </Pressable>
        )}
        {detail && post.body ? <LemmyText text={post.body} /> : null}
        <PostPreview post={post} explicit={explicit} detail={detail} />
        <LemmyPostActions
          key={post.id}
          communityHandle={communityHandle}
          post={post}
          explicit={explicit}
          onDiscussion={detail ? undefined : openDiscussion}
        />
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
        <UserAvatar
          seed={comment.author}
          url={null}
          size={COMMENT_AVATAR_SIZE}
        />
      }
      replies={replies.map((child, index) => (
        <LemmyReply
          key={child.comment.id}
          node={child}
          isLast={index === replies.length - 1}
        />
      ))}
    >
      <Byline item={comment} />
      <View className="mt-1 gap-1.5">
        <EddieBody key={comment.id} lineHeight={23}>
          <LemmyText text={comment.body} />
        </EddieBody>
        <Text
          className="font-sofiaProSoft text-[12px] tabular-nums"
          style={{ color: theme.dividerText }}
        >
          {points(comment.score)}
        </Text>
      </View>
    </EddieRowLayout>
  );
}
