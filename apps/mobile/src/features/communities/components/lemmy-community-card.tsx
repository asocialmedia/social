import { lemmyLink } from "@asm/protocols/contracts";
import type { LemmyCommunity, LemmySort } from "@asm/protocols/contracts";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { FeedTabs } from "@/features/feed/components/feed-tabs";
import { LemmyIcon } from "@/features/feed/components/lemmy-icon";
import { CountChip } from "@/features/network/components/network-panels/panel-ui";
import { ExternalVisitButton } from "@/features/profile/components/external-visit-button";
import { SettingsCard } from "@/features/settings/components/settings-ui";
import { formatNumber } from "@/lib/format/format-number";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { useAppTheme } from "@/theme";

import {
  CommunityDetailHeader,
  CommunityToolbar,
} from "./community-detail-header";
import { CommunitySourceBadge } from "./community-source";
import { LemmyAvatar, LemmyImage, LemmyText } from "./lemmy-content";
import { LemmySidebarButton, LemmyStats } from "./lemmy-sidebar";

const LEMMY_SORT_TABS = [
  { value: "active", label: "Active" },
  { value: "hot", label: "Hot" },
  { value: "new", label: "New" },
  { value: "top", label: "Top" },
] as const;

export function VisitLemmyCommunity({
  community,
}: {
  community: LemmyCommunity;
}) {
  const origin = lemmyLink(community.id);
  return origin ? (
    <ExternalVisitButton
      icon={<LemmyIcon size={20} reversed />}
      provider="Lemmy"
      onPress={() => {
        void openExternalUrl(origin);
      }}
    />
  ) : (
    <CommunitySourceBadge source="lemmy" />
  );
}

interface SortProps {
  sort: LemmySort;
  onOpenSidebar: () => void;
  onSort: (value: LemmySort) => void;
}

export function LemmyCommunityHeader({
  community,
  ...sortProps
}: SortProps & { community: LemmyCommunity }) {
  const { theme } = useAppTheme();
  return (
    <>
      <CommunityDetailHeader
        accentColor="ember"
        surfaceColor={theme.backgroundAlt}
        avatar={<LemmyAvatar community={community} size={76} />}
        banner={
          community.banner ? (
            <LemmyImage
              path={community.banner}
              explicit={community.nsfw}
              style={StyleSheet.absoluteFill}
            />
          ) : null
        }
        handle={community.handle}
        name={community.title}
        trailingAction={<VisitLemmyCommunity community={community} />}
      >
        <Text
          className="font-sofiaProSoft text-[12px] sm:text-[13px]"
          style={{ color: theme.dividerText }}
        >
          {formatNumber(community.subscribers)} subscribers
          {community.nsfw ? " · 18+" : ""}
        </Text>
      </CommunityDetailHeader>
      <LemmySortBar {...sortProps} />
    </>
  );
}

export function LemmySortBar({ sort, onOpenSidebar, onSort }: SortProps) {
  return (
    <CommunityToolbar>
      <View className="min-w-0 flex-1">
        <FeedTabs
          variant="community"
          alignment="start"
          active={sort}
          tabs={LEMMY_SORT_TABS}
          onChange={onSort}
          bordered={false}
          scrollable
        />
      </View>
      <LemmySidebarButton onOpen={onOpenSidebar} />
    </CommunityToolbar>
  );
}

export function LemmyCompactHeader({
  community,
  onPress,
}: {
  community: LemmyCommunity;
  onPress: () => void;
}) {
  const { theme } = useAppTheme();
  return (
    <CommunityToolbar>
      <Pressable
        accessibilityRole="button"
        accessibilityHint="Scroll to the top of this community"
        className="h-full flex-1 flex-row items-center gap-[8px] px-[16px] active:opacity-70"
        onPress={onPress}
      >
        <LemmyAvatar community={community} size={28} />
        <Text
          numberOfLines={1}
          className="font-sofiaProSoftBold shrink text-[14px]"
          style={{ color: theme.inputText }}
        >
          {community.title}
        </Text>
        <Text
          numberOfLines={1}
          className="font-sofiaProSoft shrink text-[12px]"
          style={{ color: theme.dividerText }}
        >
          {community.handle}
        </Text>
      </Pressable>
    </CommunityToolbar>
  );
}

export function LemmyCommunityCard({
  community,
  width,
}: {
  community: LemmyCommunity;
  width?: number;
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
      style={({ pressed }) => ({ opacity: pressed ? 0.88 : 1, width })}
    >
      <SettingsCard
        padded={false}
        style={{ overflow: "hidden", backgroundColor: theme.backgroundAlt }}
      >
        <View className="h-28 bg-slate-500/20">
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
