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
import { PanelRight, Search, X } from "lucide-react-native";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { premiumInput } from "@/components/surface/recipes";
import { useSidebarBack } from "@/components/surface/sidebar-reveal";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSearchStore } from "@/features/search/state/search-store";
import { SettingsCard } from "@/features/settings/components/settings-ui";
import { formatNumber } from "@/lib/format/format-number";
import { useScreenForeground } from "@/lib/lifecycle/use-screen-foreground";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { withAuthHeaders } from "@/lib/network/auth-headers";
import { getWithTimeout } from "@/lib/network/http-get";
import { useAppTheme } from "@/theme";

import { COMMUNITY_DISCOVERY_CATEGORIES } from "../lib/communities-api";
import type { CommunityPage } from "../lib/communities-api";
import { recentCommunityVisits } from "../lib/recent-community-visits";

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
  label: string;
  detail: string;
  select: () => void;
}

export function useCommunityDirectoryStats({
  viewer,
  scope,
  directory,
  showNative,
  sidebar,
  onCategory,
}: {
  viewer?: string;
  scope: string;
  directory: LemmyCommunity[];
  showNative: boolean;
  sidebar?: CommunityPage["sidebar"];
  onCategory: (key: string) => void;
}) {
  const { theme, isDark } = useAppTheme();
  const search = premiumInput(isDark, false);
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
  const sections: { title: string; rows: Row[] }[] = [
    {
      title: "Popular communities",
      rows: [...(sidebar?.popular ?? []), ...popular.slice(0, 3)].map(
        (community) =>
          "handle" in community
            ? {
                label: community.title,
                detail: `${community.handle} · ${formatNumber(community.subscribers)} subscribers`,
                select: () =>
                  router.push({
                    pathname: "/communities/lemmy",
                    params: { community: community.ref },
                  }),
              }
            : {
                label: community.name,
                detail: `a/${community.slug} · ${formatNumber(community._count.members)} members`,
                select: () =>
                  router.push({
                    pathname: "/a/[slug]",
                    params: { slug: community.slug },
                  }),
              }
      ),
    },
    {
      title: "Most active category",
      rows: categories.flatMap(({ source, category }) =>
        category
          ? [
              {
                label: category.label,
                detail: `${source} · ${formatNumber(category.count)} posts`,
                select: () => onCategory(category.key),
              },
            ]
          : []
      ),
    },
    {
      title: "Recently visited",
      rows: visits.map(({ community }) =>
        "handle" in community
          ? {
              label: community.title,
              detail: community.handle,
              select: () =>
                router.push({
                  pathname: "/communities/lemmy",
                  params: { community: community.ref },
                }),
            }
          : {
              label: community.name,
              detail: `a/${community.slug}`,
              select: () =>
                router.push({
                  pathname: "/a/[slug]",
                  params: { slug: community.slug },
                }),
            }
      ),
    },
    {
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
  const available =
    sections.some((section) => section.rows.length) ||
    (showNative && history.posts.some((item) => item.source === "ASM"));
  return {
    open,
    handleOpenChange: setOpen,
    available,
    button: available ? (
      <IconButton3D
        icon={PanelRight}
        size={36}
        iconSize={18}
        accessibilityLabel="Community stats and history"
        onPress={() => setOpen(true)}
      />
    ) : null,
    sidebar: (
      <SafeAreaView style={{ flex: 1 }} edges={["top", "bottom", "right"]}>
        <View className="flex-row items-center justify-between gap-2 py-3 pr-4 pl-5">
          <Pressable
            accessibilityLabel="Search on asocialmedia"
            accessibilityRole="button"
            className="h-10 flex-1 flex-row items-center gap-2 rounded-xl px-3"
            style={({ pressed }) => ({
              backgroundColor: search.background,
              boxShadow: premiumInput(isDark, pressed).shadows,
            })}
            onPress={() => {
              handleClose();
              useSearchStore.getState().open();
            }}
          >
            <Search color={search.placeholder} size={16} />
            <Text
              className="font-sofiaProSoft text-sm"
              style={{ color: search.placeholder }}
            >
              Search
            </Text>
          </Pressable>
          <IconButton3D
            icon={X}
            size={38}
            iconSize={19}
            accessibilityLabel="Close sidebar"
            onPress={handleClose}
          />
        </View>
        <ScrollView>
          <View className="gap-3 p-4">
            {sections.map(({ title, rows }) =>
              rows.length ? (
                <SettingsCard key={title}>
                  <Text
                    accessibilityRole="header"
                    className="font-sofiaProSoftBold text-base"
                    style={{ color: theme.inputText }}
                  >
                    {title}
                  </Text>
                  {rows.map((row, index) => (
                    <Pressable
                      key={index}
                      accessibilityRole="button"
                      className="py-2"
                      onPress={() => {
                        handleClose();
                        row.select();
                      }}
                    >
                      <Text
                        numberOfLines={2}
                        className="font-sofiaProSoftMed text-sm"
                        style={{ color: theme.inputText }}
                      >
                        {row.label}
                      </Text>
                      <Text
                        numberOfLines={1}
                        className="font-sofiaProSoft text-xs"
                        style={{ color: theme.dividerText }}
                      >
                        {row.detail}
                      </Text>
                    </Pressable>
                  ))}
                </SettingsCard>
              ) : null
            )}
          </View>
        </ScrollView>
      </SafeAreaView>
    ),
  };
}
