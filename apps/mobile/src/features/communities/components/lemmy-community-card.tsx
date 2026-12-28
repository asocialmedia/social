import { lemmyLink } from "@asm/protocols/contracts";
import type { LemmyCommunity, LemmySort } from "@asm/protocols/contracts";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { ExternalLink, PanelLeft } from "lucide-react-native";
import { useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";

import { DialogPanel } from "@/components/surface/dialog-panel";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import { LemmyIcon } from "@/features/feed/components/lemmy-icon";
import { CountChip } from "@/features/network/components/network-panels/panel-ui";
import { SettingsCard } from "@/features/settings/components/settings-ui";
import { formatNumber } from "@/lib/format/format-number";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { useAppTheme } from "@/theme";

import {
  CommunityDetailHeader,
  CommunitySortTab,
  CommunityToolbar,
} from "./community-detail-header";
import { CommunitySourceBadge } from "./community-source";
import { LemmyImage, LemmyText } from "./lemmy-content";

function LemmyAvatar({
  community,
  size,
  hide = false,
}: {
  community: LemmyCommunity;
  size: number;
  hide?: boolean;
}) {
  const { theme } = useAppTheme();
  return (
    <View
      className="items-center justify-center overflow-hidden rounded-xl"
      style={{ backgroundColor: theme.cardBg, width: size, height: size }}
    >
      <LemmyIcon color={theme.dividerText} size={size / 2} />
      <LemmyImage
        path={hide ? null : community.icon}
        explicit={community.nsfw}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

function LemmyStats({ community }: { community: LemmyCommunity }) {
  const { theme } = useAppTheme();
  return (
    <View className="flex-row flex-wrap gap-x-3 gap-y-1">
      <Text
        className="font-sofiaProSoftMed text-xs"
        style={{ color: theme.inputText }}
      >
        {formatNumber(community.subscribers)} subscribers
      </Text>
      <Text
        className="font-sofiaProSoftMed text-xs"
        style={{ color: theme.inputText }}
      >
        {formatNumber(community.posts)} posts
      </Text>
      <Text
        className="font-sofiaProSoftMed text-xs"
        style={{ color: theme.inputText }}
      >
        {formatNumber(community.activeMonthly)} active this month
      </Text>
    </View>
  );
}

export function LemmyCommunityHeader({
  community,
  sort,
  onSort,
}: {
  community: LemmyCommunity;
  sort: LemmySort;
  onSort: (value: LemmySort) => void;
}) {
  const { theme } = useAppTheme();
  const { width, fontScale } = useWindowDimensions();
  const [about, setAbout] = useState(false);
  const origin = lemmyLink(community.id);
  return (
    <>
      <CommunityDetailHeader
        accentColor="slate"
        avatar={<LemmyAvatar community={community} size={64} />}
        banner={
          <LemmyImage
            path={community.banner}
            explicit={community.nsfw}
            style={StyleSheet.absoluteFill}
          />
        }
        handle={community.handle}
        name={community.title}
        actions={
          <>
            <CommunitySourceBadge source="lemmy" />
            {community.nsfw ? <CountChip label="18+" /> : null}
            {origin ? (
              <IconButton3D
                icon={ExternalLink}
                size={36}
                iconSize={16}
                accessibilityLabel="Open original community"
                onPress={() => {
                  void openExternalUrl(origin);
                }}
              />
            ) : null}
          </>
        }
      >
        <Text
          className="font-sofiaProSoft text-sm"
          style={{ color: theme.dividerText }}
        >
          · {formatNumber(community.subscribers)} subscribers
        </Text>
      </CommunityDetailHeader>
      <CommunityToolbar>
        <IconButton3D
          icon={PanelLeft}
          size={36}
          iconSize={18}
          accessibilityLabel="About and rules"
          onPress={() => setAbout(true)}
        />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ alignItems: "center", gap: 4 }}
          accessibilityRole="tablist"
        >
          {(["active", "hot", "new", "top"] as const).map((value) => (
            <CommunitySortTab
              key={value}
              accentColor="slate"
              value={value}
              selected={sort === value}
              onPress={() => onSort(value)}
              showIcon={width / fontScale >= 410}
            />
          ))}
        </ScrollView>
      </CommunityToolbar>
      {about ? (
        <DialogPanel
          title="About & rules"
          description={community.handle}
          onClose={() => setAbout(false)}
          leading={<LemmyAvatar community={community} size={44} />}
        >
          <View className="gap-4">
            <LemmyStats community={community} />
            {community.description ? (
              <LemmyText text={community.description} />
            ) : null}
          </View>
        </DialogPanel>
      ) : null}
    </>
  );
}

export function LemmyCommunityCard({
  community,
}: {
  community: LemmyCommunity;
}) {
  const router = useRouter();
  const { theme } = useAppTheme();
  return (
    <Pressable
      accessibilityLabel={`Open ${community.handle} on Lemmy${community.nsfw ? ", 18+" : ""}`}
      accessibilityRole="button"
      onPress={() =>
        router.push({
          pathname: "/communities/lemmy",
          params: { community: community.ref },
        })
      }
      style={({ pressed }) => ({ opacity: pressed ? 0.88 : 1 })}
    >
      <SettingsCard
        padded={false}
        style={{ overflow: "hidden", backgroundColor: theme.backgroundAlt }}
      >
        <View className="h-28 bg-orange-500/20">
          <LemmyImage
            path={community.nsfw ? null : community.banner}
            explicit={community.nsfw}
            style={StyleSheet.absoluteFill}
          />
          <LinearGradient
            colors={["transparent", theme.backgroundAlt]}
            style={StyleSheet.absoluteFill}
          />
          <View className="absolute top-3 left-3">
            <CommunitySourceBadge source="lemmy" />
          </View>
          {community.nsfw ? (
            <View className="absolute top-3 right-3">
              <CountChip label="18+" />
            </View>
          ) : null}
        </View>
        <View className="-mt-8 gap-2 px-4 pb-4">
          <LemmyAvatar community={community} size={56} hide={community.nsfw} />
          <View>
            <Text
              className="font-sofiaProSoftBold text-lg"
              style={{ color: theme.inputText }}
              numberOfLines={1}
            >
              {community.title}
            </Text>
            <Text
              className="font-sofiaProSoft text-sm"
              style={{ color: theme.dividerText }}
              numberOfLines={1}
            >
              {community.handle}
            </Text>
          </View>
          <LemmyText
            text={
              community.nsfw
                ? "Open this community to review its 18+ notice."
                : community.description
            }
            preview
          />
          <View
            className="border-t pt-3"
            style={{ borderColor: theme.cardBorder }}
          >
            <LemmyStats community={community} />
          </View>
        </View>
      </SettingsCard>
    </Pressable>
  );
}
