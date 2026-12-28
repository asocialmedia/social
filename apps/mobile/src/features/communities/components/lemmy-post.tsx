import { lemmyLink } from "@asm/protocols/contracts";
import type { LemmyComment, LemmyPost } from "@asm/protocols/contracts";
import { useRouter } from "expo-router";
import { ExternalLink, MessageCircle } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { LemmyIcon } from "@/features/feed/components/lemmy-icon";
import { postCardStyles as styles } from "@/features/feed/components/post-card";
import { formatRelativeDate } from "@/features/feed/lib/feed-types";
import { hostLabel } from "@/features/home/components/profile-utils";
import { SettingsWell } from "@/features/settings/components/settings-ui";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { useAppTheme } from "@/theme";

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

function LinkPreview({ post, detail }: { post: LemmyPost; detail: boolean }) {
  const { theme } = useAppTheme();
  const link = post.url && lemmyLink(post.url);
  if (!link) {
    return null;
  }
  const preview = (
    <SettingsWell>
      <View className="gap-1">
        <Text
          className="font-sofiaProSoftMed text-xs text-orange-500"
          numberOfLines={1}
        >
          {hostLabel(link)} ↗
        </Text>
        {post.linkTitle ? (
          <Text
            className="font-sofiaProSoftBold text-sm"
            numberOfLines={2}
            style={{ color: theme.inputText }}
          >
            {post.linkTitle}
          </Text>
        ) : null}
        {post.linkDescription ? (
          <Text
            className="font-sofiaProSoft text-sm"
            numberOfLines={3}
            style={{ color: theme.dividerText }}
          >
            {post.linkDescription}
          </Text>
        ) : null}
      </View>
    </SettingsWell>
  );
  return detail ? (
    <Pressable
      accessibilityRole="link"
      onPress={() => {
        void openExternalUrl(link);
      }}
    >
      {preview}
    </Pressable>
  ) : (
    preview
  );
}

export function LemmyPostCard({
  post,
  matureCommunity,
  detail = false,
}: {
  post: LemmyPost;
  matureCommunity: boolean;
  detail?: boolean;
}) {
  const { theme } = useAppTheme();
  const router = useRouter();
  const original = lemmyLink(post.id);
  const explicit = post.nsfw || matureCommunity;
  const muted = { color: theme.dividerText };
  const identity = (
    <View style={styles.mainRow}>
      <View style={styles.rail}>
        <View
          className="items-center justify-center"
          style={[styles.avatar, { backgroundColor: theme.cardBg }]}
        >
          <LemmyIcon color={theme.inputText} size={24} />
        </View>
      </View>
      <View style={styles.content}>
        <View style={styles.headerRow}>
          <Byline item={post} />
          {detail && original ? (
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
        <Text style={[styles.handle, muted]}>
          Lemmy{explicit ? " · 18+" : ""}
        </Text>
      </View>
    </View>
  );
  const body = (
    <View className="gap-2" style={styles.body}>
      <Text
        className={
          detail
            ? "font-sofiaProSoftBold text-xl"
            : "font-sofiaProSoftBold text-base"
        }
        style={{ color: theme.inputText }}
        selectable={detail}
      >
        {post.title}
      </Text>
      {post.body ? <LemmyText text={post.body} preview={!detail} /> : null}
      {post.image || post.url ? (
        <View style={styles.mediaColumn}>
          {detail || !explicit ? (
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
          <LinkPreview post={post} detail={detail} />
        </View>
      ) : null}
      <View style={styles.meta}>
        <Text style={[styles.date, muted]}>
          {post.score.toLocaleString()} points
        </Text>
        <Text style={[styles.dot, muted]}>·</Text>
        <MessageCircle size={14} color={theme.dividerText} />
        <Text style={[styles.date, muted]}>
          {post.comments.toLocaleString()} comments
        </Text>
      </View>
    </View>
  );
  const card = (
    <View
      style={[
        styles.card,
        {
          paddingVertical: 16,
          borderBottomWidth: 1,
          borderBottomColor: theme.cardBorder,
        },
      ]}
    >
      {identity}
      <View style={{ paddingLeft: detail ? 0 : 48 }}>{body}</View>
    </View>
  );
  return detail ? (
    card
  ) : (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Open Lemmy discussion, ${post.title} by ${post.author}${explicit ? ", 18+" : ""}`}
      onPress={() =>
        router.push({
          pathname: "/communities/lemmy",
          params: { post: post.ref },
        })
      }
      style={({ pressed }) => (pressed ? styles.cardPressed : undefined)}
    >
      {card}
    </Pressable>
  );
}

export function LemmyReply({ comment }: { comment: LemmyComment }) {
  const { theme } = useAppTheme();
  return (
    <View style={styles.card}>
      <View
        className="gap-2 py-3"
        style={
          comment.depth > 0
            ? {
                borderLeftColor: theme.cardBorder,
                borderLeftWidth: 2,
                marginLeft: Math.min(comment.depth - 1, 5) * 12,
                paddingLeft: 12,
              }
            : undefined
        }
      >
        <View style={styles.headerRow}>
          <LemmyIcon color={theme.dividerText} />
          <Byline item={comment} />
        </View>
        <LemmyText text={comment.body} />
        <Text style={[styles.date, { color: theme.dividerText }]}>
          {comment.score.toLocaleString()} points
        </Text>
      </View>
    </View>
  );
}
