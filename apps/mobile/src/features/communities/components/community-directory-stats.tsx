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
import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { authClient } from "@/features/auth/lib/auth-client";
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
import { CommunitySidebarButton } from "./lemmy-sidebar";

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

export function CommunityDirectoryStats({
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
  const { theme } = useAppTheme();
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
  if (
    !sections.some((section) => section.rows.length) &&
    !(showNative && history.posts.some((item) => item.source === "ASM"))
  ) {
    return null;
  }
  return (
    <CommunitySidebarButton
      label="Community stats and history"
      onOpenChange={setOpen}
      title="Community stats and history"
    >
      {(close) => (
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
                      close();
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
      )}
    </CommunitySidebarButton>
  );
}
