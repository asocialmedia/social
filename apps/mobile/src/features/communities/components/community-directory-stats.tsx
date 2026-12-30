import {
  lemmyActiveCategory,
  lemmyDiscoverySections,
} from "@asm/protocols/contracts";
import type { LemmyCommunity } from "@asm/protocols/contracts";
import {
  useCommunityHistory,
  useNativePostPreviews,
  visibleCommunityHistory,
} from "@asm/ui/lib/community-history";
import { useRouter } from "expo-router";
import type { LucideIcon } from "lucide-react-native";
import {
  Clock,
  FileText,
  Flame,
  PanelRight,
  TrendingUp,
  Users,
} from "lucide-react-native";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { useSidebarBack } from "@/components/surface/sidebar-reveal";
import { authClient } from "@/features/auth/lib/auth-client";
import { formatRelativeDate } from "@/features/feed/lib/feed-types";
import { RightSidebarContent } from "@/features/home/components/right-sidebar-content";
import { surface3d } from "@/features/messages/lib/message-recipes";
import { formatNumber } from "@/lib/format/format-number";
import { useScreenForeground } from "@/lib/lifecycle/use-screen-foreground";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { withAuthHeaders } from "@/lib/network/auth-headers";
import { getWithTimeout } from "@/lib/network/http-get";
import { useAppTheme } from "@/theme";

import { COMMUNITY_DISCOVERY_CATEGORIES } from "../lib/communities-api";
import type { CommunityData, CommunityPage } from "../lib/communities-api";
import type { CommunitySource } from "../lib/community-discovery";
import { recentCommunityVisits } from "../lib/recent-community-visits";
import { CommunityAvatar } from "./community-avatar";
import { CommunitySourceMenu } from "./community-source";
import { LemmyAvatar } from "./lemmy-content";

async function readPreviews(path: string, signal: AbortSignal) {
  const cookie = await authClient.getCookie();
  return getWithTimeout(
    getApiBaseUrl() + path,
    {
      cache: "no-store",
      headers: withAuthHeaders({}, cookie),
      signal,
    },
    { fresh: true }
  );
}

interface Row {
  community?: CommunityData | LemmyCommunity;
  metric?: string;
  metricIcon?: LucideIcon;
  metricLabel?: string;
  label: string;
  detail: string;
  select: () => void;
}

function DirectoryAvatar({
  community,
  icon: Icon,
}: {
  community?: Row["community"];
  icon: LucideIcon;
}) {
  if (!community) {
    return (
      <View className="size-8 items-center justify-center rounded-xl bg-orange-500/10">
        <Icon color="#f97316" size={16} />
      </View>
    );
  }
  return "handle" in community ? (
    <LemmyAvatar community={community} size={32} hide={community.nsfw} />
  ) : (
    <CommunityAvatar community={community} size={32} />
  );
}

export function useCommunityDirectoryStats({
  auras,
  viewer,
  scope,
  directory,
  showNative,
  sidebar,
  onCategory,
  source: selectedSource,
  onSourceChange,
}: {
  auras?: CommunityPage["auras"];
  viewer?: string;
  scope: string;
  directory: LemmyCommunity[];
  showNative: boolean;
  sidebar?: CommunityPage["sidebar"];
  source: CommunitySource;
  onSourceChange: (source: CommunitySource) => void;
  onCategory: (key: string) => void;
}) {
  const { theme, isDark } = useAppTheme();
  const card = surface3d(isDark);
  const router = useRouter();
  const history = useCommunityHistory(viewer);
  const [open, setOpen] = useState(false);
  const foreground = useScreenForeground();
  const previews = useNativePostPreviews(
    history,
    scope,
    showNative && open && foreground,
    readPreviews
  );
  const recent = visibleCommunityHistory(history, directory, scope, previews);
  const { popular } = lemmyDiscoverySections(directory);
  const categories = [
    { source: "ASM", category: sidebar?.activeCategory },
    {
      source: "Lemmy",
      category: lemmyActiveCategory(directory, COMMUNITY_DISCOVERY_CATEGORIES),
    },
  ];
  const visits = recentCommunityVisits([
    ...(sidebar?.recentVisits ?? []),
    ...recent.communities,
  ]);
  function communityRow(community: CommunityData | LemmyCommunity): Row {
    return "handle" in community
      ? {
          community,
          label: community.title,
          detail: community.handle,
          select: () =>
            router.push({
              pathname: "/communities/lemmy",
              params: { community: community.ref },
            }),
        }
      : {
          community,
          label: community.name,
          detail: `a/${community.slug}`,
          select: () =>
            router.push({
              pathname: "/a/[slug]",
              params: { slug: community.slug },
            }),
        };
  }
  const sections: { title: string; icon: LucideIcon; rows: Row[] }[] = [
    {
      title: "Popular communities",
      icon: Users,
      rows: [...(sidebar?.popular ?? []), ...popular.slice(0, 3)].map(
        (community) => ({
          ...communityRow(community),
          metric: formatNumber(
            "subscribers" in community
              ? community.subscribers
              : community._count.members
          ),
          metricIcon: Users,
          metricLabel: "subscribers" in community ? "subscribers" : "members",
        })
      ),
    },
    {
      title: "Top by aura",
      icon: Flame,
      rows: (sidebar?.topByAura ?? []).map((community) => ({
        ...communityRow(community),
        metric: formatNumber(auras?.[community.id] ?? 0),
        metricIcon: Flame,
        metricLabel: "aura",
      })),
    },
    {
      icon: TrendingUp,
      title: "Most active category",
      rows: categories.flatMap(({ source, category }) =>
        category
          ? [
              {
                label: category.label,
                detail: source,
                metric: formatNumber(category.count),
                metricLabel: "posts",
                metricIcon: FileText,
                select: () => onCategory(category.key),
              },
            ]
          : []
      ),
    },
    {
      title: "Recently visited",
      icon: Clock,
      rows: visits.map(({ community, visitedAt }) => ({
        ...communityRow(community),
        metric: formatRelativeDate(new Date(visitedAt).toISOString()),
      })),
    },
    {
      icon: FileText,
      title: "Recently viewed posts",
      rows: recent.posts.map(({ id, label, title, target }) => ({
        label: title,
        detail: label,
        select: () =>
          target.source === "ASM"
            ? router.push(`/a/${target.slug}/posts/${id}`)
            : router.push({
                pathname: "/communities/lemmy",
                params: { post: target.ref },
              }),
      })),
    },
  ];
  const handleClose = () => setOpen(false);
  useSidebarBack(open, handleClose);
  return {
    open,
    handleOpenChange: setOpen,
    button: (
      <IconButton3D
        icon={PanelRight}
        inset
        size={36}
        iconSize={18}
        accessibilityLabel="Community stats and history"
        onPress={() => setOpen(true)}
      />
    ),
    sidebar: (
      <RightSidebarContent
        onClose={handleClose}
        header={
          <CommunitySourceMenu
            source={selectedSource}
            onChange={onSourceChange}
          />
        }
      >
        {sections.map(({ title, rows, icon: Icon }) =>
          rows.length ? (
            <View
              key={title}
              className="gap-0.5 rounded-2xl border p-2"
              style={{
                backgroundColor: theme.cardBg,
                borderColor: card.border,
                boxShadow: card.shadows,
              }}
            >
              <View className="flex-row items-center gap-2 px-2 pt-1 pb-2">
                <Icon color="#f97316" size={16} />
                <Text
                  accessibilityRole="header"
                  className="font-sofiaProSoftBold flex-1 text-sm"
                  style={{ color: theme.inputText }}
                >
                  {title}
                </Text>
              </View>
              {rows.map(
                (
                  {
                    community,
                    label,
                    detail,
                    metric,
                    metricIcon: MetricIcon,
                    metricLabel,
                    select,
                  },
                  index
                ) => (
                  <Pressable
                    key={community?.id ?? index}
                    accessibilityRole="button"
                    accessibilityLabel={[label, detail, metric, metricLabel]
                      .filter(Boolean)
                      .join(" ")}
                    className="flex-row items-center gap-2.5 rounded-xl px-2 py-1.5"
                    style={({ pressed }) => ({
                      backgroundColor: pressed
                        ? theme.dividerLine
                        : "transparent",
                    })}
                    onPress={() => {
                      handleClose();
                      select();
                    }}
                  >
                    <DirectoryAvatar community={community} icon={Icon} />
                    <View className="min-w-0 flex-1">
                      <Text
                        numberOfLines={community ? 1 : 2}
                        className="font-sofiaProSoftMed text-sm"
                        style={{ color: theme.inputText }}
                      >
                        {label}
                      </Text>
                      <Text
                        numberOfLines={1}
                        className="font-sofiaProSoft text-xs"
                        style={{ color: theme.dividerText }}
                      >
                        {detail}
                      </Text>
                    </View>
                    {metric ? (
                      <View className="flex-row items-center gap-1">
                        {MetricIcon ? (
                          <MetricIcon
                            size={13}
                            color={
                              MetricIcon === Flame
                                ? "#f97316"
                                : theme.dividerText
                            }
                          />
                        ) : null}
                        <Text
                          className="font-sofiaProSoftMed text-xs"
                          style={{ color: theme.dividerText }}
                        >
                          {metric}
                        </Text>
                      </View>
                    ) : null}
                  </Pressable>
                )
              )}
            </View>
          ) : null
        )}
      </RightSidebarContent>
    ),
  };
}
