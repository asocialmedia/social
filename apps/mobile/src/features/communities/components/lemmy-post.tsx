import { lemmyLink } from "@asm/protocols/contracts";
import type { LemmyComment, LemmyPost } from "@asm/protocols/contracts";
import { useRouter } from "expo-router";
import { ExternalLink } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";

import { formatRelativeDate } from "@/features/feed/lib/feed-types";
import { hostLabel } from "@/features/home/components/profile-utils";
import {
  SettingsButton,
  SettingsCard,
  SettingsWell,
} from "@/features/settings/components/settings-ui";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { useAppTheme } from "@/theme";

import { LemmyImage, LemmyText } from "./lemmy-content";

function Byline({ item }: { item: LemmyComment | LemmyPost }) {
  const { theme } = useAppTheme();
  return (
    <Text
      className="font-sofiaProSoftMed text-xs"
      style={{ color: theme.dividerText }}
    >
      {item.author} · {formatRelativeDate(item.published)}
    </Text>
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
  const link = post.url && lemmyLink(post.url);
  const original = lemmyLink(post.id);
  const explicit = post.nsfw || matureCommunity;
  const card = (
    <SettingsCard>
      <View className="gap-3">
        <Byline item={post} />
        <Text
          className="font-sofiaProSoftBold text-lg"
          style={{ color: theme.inputText }}
          selectable={detail}
        >
          {explicit ? "18+ · " : ""}
          {post.title}
        </Text>
        {post.body ? <LemmyText text={post.body} preview={!detail} /> : null}
        {detail || !explicit ? (
          <LemmyImage
            path={post.image}
            label={post.title}
            explicit={explicit}
            contain={detail}
            style={{
              width: "100%",
              height: detail ? 280 : 160,
              borderRadius: 12,
            }}
          />
        ) : null}
        {link ? (
          <Pressable
            accessibilityRole="link"
            disabled={!detail}
            onPress={() => {
              void openExternalUrl(link);
            }}
          >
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
          </Pressable>
        ) : null}
        <View className="flex-row flex-wrap items-center gap-3">
          <Text
            className="font-sofiaProSoftMed text-xs"
            style={{ color: theme.dividerText }}
          >
            Lemmy · {post.score.toLocaleString()} points ·{" "}
            {post.comments.toLocaleString()} comments
          </Text>
          {detail && original ? (
            <SettingsButton
              size="sm"
              tone="gray"
              label="Original post"
              trailingIcon={ExternalLink}
              onPress={() => {
                void openExternalUrl(original);
              }}
            />
          ) : null}
        </View>
      </View>
    </SettingsCard>
  );
  if (detail) {
    return card;
  }
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() =>
        router.push({
          pathname: "/communities/lemmy",
          params: { post: post.ref },
        })
      }
      style={({ pressed }) => ({ opacity: pressed ? 0.88 : 1 })}
    >
      {card}
    </Pressable>
  );
}

export function LemmyReply({ comment }: { comment: LemmyComment }) {
  const { theme } = useAppTheme();
  return (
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
      <Byline item={comment} />
      <LemmyText text={comment.body} />
      <Text
        className="font-sofiaProSoft text-xs"
        style={{ color: theme.dividerText }}
      >
        {comment.score.toLocaleString()} points
      </Text>
    </View>
  );
}
