import { useRouter } from "expo-router";
import {
  ChevronRight,
  Flame,
  RefreshCw,
  TrendingUp,
} from "lucide-react-native";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import { panel3d } from "@/components/surface/recipes";
import { authClient } from "@/features/auth/lib/auth-client";
import { useProtocolResource } from "@/features/network/state/use-protocol-resource";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { withAuthHeaders } from "@/lib/network/auth-headers";
import { useAppTheme } from "@/theme";

import type { Trends } from "../lib/trends";
import {
  mergeTrends,
  trendLink,
  trendPreviewLimit,
  trendsSchema,
} from "../lib/trends";

export function useTrends(part: "asm" | "bluesky", scope: string) {
  return useProtocolResource<Trends>(
    `trends:${scope}:${part}`,
    async (signal, force, previous) => {
      const response = await fetch(
        `${getApiBaseUrl()}/api/recommendations/trending?part=${part === "asm" ? "asm" : "network"}${force ? "&refresh=1" : ""}`,
        { headers: withAuthHeaders({}, await authClient.getCookie()), signal }
      );
      if (!response.ok) {
        throw new Error("Couldn’t load trends");
      }
      return mergeTrends(previous, trendsSchema.parse(await response.json()));
    },
    true,
    60_000
  );
}
export function ExploreTrends({ scope }: { scope: string }) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const { theme, isDark } = useAppTheme();
  const surface = panel3d(isDark);
  const local = useTrends("asm", scope);
  const remote = useTrends("bluesky", scope);
  const tags = local.data?.items.filter((item) => !("topic" in item)) ?? [];
  const topics = remote.data?.items.filter((item) => "topic" in item) ?? [];
  const leaders = local.data?.topAura ?? [];
  const items = Array.from(
    { length: Math.max(tags.length, topics.length) },
    (_, index) => [tags[index], topics[index]]
  )
    .flat()
    .filter((item) => item !== undefined)
    .map(trendLink);
  const failed = Boolean(
    local.error ||
    remote.error ||
    local.data?.unavailable.length ||
    remote.data?.unavailable.length
  );
  if (!items.length && !leaders.length && !failed) {
    return null;
  }
  const previewLimit = trendPreviewLimit(topics);
  const showMore = items.length > previewLimit || leaders.length > 3;
  const label = {
    color: theme.inputText,
    fontFamily: "SofiaProBold",
    fontSize: 15,
  };
  const muted = {
    color: theme.dividerText,
    fontFamily: "SofiaProReg",
    fontSize: 12,
  };
  const openUser = (username: string) =>
    router.push({ pathname: "/users/[username]", params: { username } });
  return (
    <View
      className="mx-4 my-3 gap-1 rounded-3xl px-4 py-3"
      style={{
        backgroundColor: surface.background,
        boxShadow: surface.shadows,
      }}
    >
      <View className="flex-row items-center gap-2">
        {items.length ? (
          <TrendingUp size={18} color={theme.dividerText} />
        ) : (
          <Flame size={17} color="#f56522" fill="#f56522" />
        )}
        <Text className="flex-1" style={label}>
          {items.length || !leaders.length ? "Trending" : "Top Aura"}
        </Text>
        <IconButton3D
          accessibilityLabel="Refresh trending"
          icon={RefreshCw}
          iconSize={14}
          disabled={local.loading || remote.loading}
          onPress={() => {
            void local.refetch(true);
            void remote.refetch(true);
          }}
        />
      </View>
      {failed ? (
        <Text style={muted}>
          Some trends couldn’t load. Tap refresh to retry.
        </Text>
      ) : null}
      {(expanded ? items : items.slice(0, previewLimit)).map((item) => (
        <Pressable
          key={item.kind + item.target}
          accessibilityRole="link"
          className="min-h-11 flex-row items-center gap-2 active:opacity-60"
          onPress={() => {
            if (item.kind === "topic") {
              void openExternalUrl(item.target);
            } else if (item.kind === "tag") {
              router.push({
                pathname: "/hashtag/[tag]",
                params: { tag: item.target },
              });
            } else {
              openUser(item.target);
            }
          }}
        >
          <Text
            style={[label, { fontSize: 14 }]}
            className="flex-1"
            numberOfLines={1}
          >
            {item.label}
          </Text>
          <Text style={muted}>{item.context}</Text>
          <ChevronRight size={14} color={theme.dividerText} />
        </Pressable>
      ))}
      {items.length && leaders.length ? (
        <View
          className="mt-1 flex-row items-center gap-2 border-t pt-3 pb-1"
          style={{ borderTopColor: theme.cardBorder }}
        >
          <Flame size={17} color="#f56522" fill="#f56522" />
          <Text style={label}>Top Aura</Text>
        </View>
      ) : null}
      {(expanded ? leaders : leaders.slice(0, 3)).map((user) => (
        <Pressable
          key={user.username}
          accessibilityRole="link"
          className="min-h-12 flex-row items-center gap-3 py-1 active:opacity-60"
          onPress={() => openUser(user.username)}
        >
          <UserAvatar size={34} url={user.avatarUrl} username={user.username} />
          <View className="flex-1">
            <Text style={[label, { fontSize: 14 }]} numberOfLines={1}>
              {user.displayName || user.username}
            </Text>
            <Text style={muted} numberOfLines={1}>
              @{user.username}
            </Text>
          </View>
          <View className="flex-row items-center gap-1">
            <Flame size={14} color="#f56522" fill="#f56522" />
            <Text
              accessibilityLabel={`${user.aura} aura`}
              style={[label, { fontSize: 13 }]}
            >
              {user.aura.toLocaleString()}
            </Text>
          </View>
        </Pressable>
      ))}
      {showMore ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          className="min-h-11 items-center justify-center"
          onPress={() => setExpanded((value) => !value)}
        >
          <Text className="text-primary text-sm font-semibold">
            {expanded ? "Show less" : "See all"}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
