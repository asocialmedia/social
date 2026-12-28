import { lemmyLink } from "@asm/protocols/contracts";
import type { LemmyCommunity } from "@asm/protocols/contracts";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { ExternalLink, Network } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { CountChip } from "@/features/network/components/network-panels/panel-ui";
import {
  SettingsButton,
  SettingsCard,
} from "@/features/settings/components/settings-ui";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { useAppTheme } from "@/theme";

import { LemmyImage, LemmyText } from "./lemmy-content";

export function LemmyCommunityCard({
  community,
  detail = false,
}: {
  community: LemmyCommunity;
  detail?: boolean;
}) {
  const router = useRouter();
  const { theme } = useAppTheme();
  const [expanded, setExpanded] = useState(false);
  const origin = lemmyLink(community.id);
  const hideMature = !detail && community.nsfw;
  const card = (
    <SettingsCard padded={false} style={{ overflow: "hidden" }}>
      <View className="h-28 bg-orange-500/20">
        <LemmyImage
          path={hideMature ? null : community.banner}
          explicit={community.nsfw}
          style={StyleSheet.absoluteFill}
        />
        <LinearGradient
          colors={["transparent", theme.cardBg]}
          style={StyleSheet.absoluteFill}
        />
        <View className="absolute top-3 left-3">
          <CountChip
            label={
              community.nsfw ? "Lemmy · 18+ · Read-only" : "Lemmy · Read-only"
            }
          />
        </View>
      </View>
      <View className="gap-2 px-4 pb-4">
        <View
          className="-mt-8 size-14 items-center justify-center overflow-hidden rounded-2xl border-2"
          style={{
            backgroundColor: theme.backgroundAlt,
            borderColor: theme.cardBg,
          }}
        >
          <Network color={theme.dividerText} size={24} />
          <LemmyImage
            path={hideMature ? null : community.icon}
            explicit={community.nsfw}
            style={StyleSheet.absoluteFill}
          />
        </View>
        <View>
          <Text
            className="font-sofiaProSoftBold text-lg"
            style={{ color: theme.inputText }}
            numberOfLines={detail ? undefined : 2}
          >
            {community.title}
          </Text>
          <Text
            className="font-sofiaProSoft text-sm"
            style={{ color: theme.dividerText }}
          >
            {community.handle}
          </Text>
        </View>
        {community.description ? (
          <LemmyText
            text={
              hideMature
                ? "Open this community to review its 18+ notice."
                : community.description
            }
            preview={!detail || !expanded}
          />
        ) : null}
        <View
          className="flex-row flex-wrap gap-x-3 gap-y-1 border-t pt-3"
          style={{ borderColor: theme.cardBorder }}
        >
          <Text
            className="font-sofiaProSoftMed text-xs"
            style={{ color: theme.inputText }}
          >
            {community.subscribers.toLocaleString()} subscribers
          </Text>
          <Text
            className="font-sofiaProSoftMed text-xs"
            style={{ color: theme.inputText }}
          >
            {community.posts.toLocaleString()} posts
          </Text>
          <Text
            className="font-sofiaProSoftMed text-xs"
            style={{ color: theme.inputText }}
          >
            {community.activeMonthly.toLocaleString()} active this month
          </Text>
        </View>
        {detail ? (
          <View className="mt-2 flex-row flex-wrap gap-3">
            {community.description ? (
              <SettingsButton
                label={expanded ? "Show less" : "About & rules"}
                size="sm"
                tone="gray"
                onPress={() => setExpanded(!expanded)}
              />
            ) : null}
            {origin ? (
              <SettingsButton
                label="Original"
                size="sm"
                tone="gray"
                trailingIcon={ExternalLink}
                onPress={() => {
                  void openExternalUrl(origin);
                }}
              />
            ) : null}
          </View>
        ) : null}
      </View>
    </SettingsCard>
  );
  if (detail) {
    return card;
  }
  return (
    <Pressable
      accessibilityLabel={`Open ${community.handle} on Lemmy, read-only${community.nsfw ? ", 18+" : ""}`}
      accessibilityRole="button"
      onPress={() =>
        router.push({
          pathname: "/communities/lemmy",
          params: { community: community.ref },
        })
      }
      style={({ pressed }) => ({ opacity: pressed ? 0.88 : 1 })}
    >
      {card}
    </Pressable>
  );
}
