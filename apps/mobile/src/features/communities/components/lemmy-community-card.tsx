import { lemmyLink } from "@asm/protocols/contracts";
import type { LemmyCommunity, LemmySort } from "@asm/protocols/contracts";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { Users, Activity } from "lucide-react-native";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";

import { LemmyIcon } from "@/features/feed/components/lemmy-icon";
import { CountChip } from "@/features/network/components/network-panels/panel-ui";
import { ExternalVisitButton } from "@/features/profile/components/external-visit-button";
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
import { LemmySidebarButton, LemmyStats } from "./lemmy-sidebar";

export function LemmyAvatar({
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
      accessible
      accessibilityLabel={`${community.title} community`}
      className="items-center justify-center overflow-hidden rounded-xl"
      style={{ backgroundColor: theme.cardBg, width: size, height: size }}
    >
      <LemmyIcon size={size / 2} />
      <LemmyImage
        path={hide ? null : community.icon}
        explicit={community.nsfw}
        style={StyleSheet.absoluteFill}
      />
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
  const origin = lemmyLink(community.id);
  return (
    <>
      <View>
        <CommunityDetailHeader
          accentColor="ember"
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
          actions={
            <>
              <View className="min-w-[130px] flex-1 gap-1">
                <View className="flex-row items-center gap-1.5">
                  <Users size={14} color={theme.dividerText} />
                  <Text
                    className="font-sofiaProSoftMed shrink text-sm"
                    style={{ color: theme.inputText }}
                  >
                    {formatNumber(community.subscribers)} subscribers
                  </Text>
                </View>
                <View className="flex-row items-center gap-1.5">
                  <Activity size={14} color={theme.dividerText} />
                  <Text
                    className="font-sofiaProSoft shrink text-xs"
                    style={{ color: theme.dividerText }}
                  >
                    {formatNumber(community.activeMonthly)} active this month
                  </Text>
                </View>
              </View>
              {origin ? (
                <ExternalVisitButton
                  icon={<LemmyIcon reversed />}
                  provider="Lemmy"
                  onPress={() => {
                    void openExternalUrl(origin);
                  }}
                />
              ) : null}
            </>
          }
        >
          {community.nsfw ? <CountChip label="18+" /> : null}
        </CommunityDetailHeader>
        <View className="absolute top-3 left-3">
          <CommunitySourceBadge source="lemmy" />
        </View>
        <View className="absolute top-3 right-3">
          <LemmySidebarButton community={community} />
        </View>
      </View>
      <CommunityToolbar>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ alignItems: "center", flexGrow: 1 }}
          accessibilityRole="tablist"
        >
          {(["active", "hot", "new", "top"] as const).map((value) => (
            <CommunitySortTab
              key={value}
              value={value}
              selected={sort === value}
              onPress={() => onSort(value)}
              showIcon={width / fontScale >= 365}
            />
          ))}
        </ScrollView>
      </CommunityToolbar>
    </>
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
