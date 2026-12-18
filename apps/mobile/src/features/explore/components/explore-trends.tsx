import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { panel3d } from "@/components/surface/recipes";
import { authClient } from "@/features/auth/lib/auth-client";
import { useProtocolResource } from "@/features/network/state/use-protocol-resource";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { withAuthHeaders } from "@/lib/network/auth-headers";
import { useAppTheme } from "@/theme";

import { trendLink, trendsSchema } from "../lib/trends";

function useTrends(part: "asm" | "bluesky", scope: string) {
  return useProtocolResource(
    `trends:${scope}:${part}`,
    async (signal) => {
      const response = await fetch(
        `${getApiBaseUrl()}/api/recommendations/trending?part=${part}`,
        { headers: withAuthHeaders({}, await authClient.getCookie()), signal }
      );
      if (!response.ok) {
        throw new Error("Couldn’t load trends");
      }
      return trendsSchema.parse(await response.json());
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
  const tags =
    local.data?.items.filter((item) => item.type !== "bluesky_topic") ?? [];
  const topics =
    remote.data?.items.filter((item) => item.type === "bluesky_topic") ?? [];
  const leaders = local.data?.topAura ?? [];
  const items = Array.from(
    { length: Math.max(tags.length, topics.length, leaders.length) },
    (_, i) => [tags[i], topics[i], leaders[i]]
  )
    .flat()
    .filter((item) => item !== undefined)
    .map(trendLink);
  if (
    !items.length &&
    !local.error &&
    !remote.error &&
    !local.data?.unavailable.length &&
    !remote.data?.unavailable.length
  ) {
    return null;
  }
  return (
    <View className="gap-2 py-3">
      <View className="flex-row items-center justify-between px-4">
        <Text
          className="text-base font-semibold"
          style={{ color: theme.inputText }}
        >
          Trending now
        </Text>
        {items.length > 4 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            hitSlop={10}
            onPress={() => setExpanded((value) => !value)}
          >
            <Text className="text-primary py-2 text-sm font-semibold">
              {expanded ? "Show less" : "See all"}
            </Text>
          </Pressable>
        ) : null}
      </View>
      <View className="flex-row flex-wrap justify-between gap-y-2 px-4 py-1">
        {(expanded ? items : items.slice(0, 4)).map((item) => (
          <Pressable
            accessibilityRole="link"
            key={item.kind + item.target + item.context}
            onPress={() => {
              if (item.kind === "topic") {
                void openExternalUrl(item.target);
              } else if (item.kind === "tag") {
                router.push({
                  pathname: "/hashtag/[tag]",
                  params: { tag: item.target },
                });
              } else {
                router.push({
                  pathname: "/users/[username]",
                  params: { username: item.target },
                });
              }
            }}
            className="justify-center gap-1 rounded-2xl px-3 py-2"
            style={({ pressed }) => ({
              width: "48.5%",
              backgroundColor: surface.background,
              boxShadow: surface.shadows,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Text
              numberOfLines={1}
              style={{ color: theme.inputText, fontFamily: "SofiaProBold" }}
            >
              {item.label}
            </Text>
            <Text className="text-xs" style={{ color: theme.dividerText }}>
              {item.context}
            </Text>
          </Pressable>
        ))}
        {local.error || local.data?.unavailable.length ? (
          <SettingsButton
            size="sm"
            tone="gray"
            label="Retry ASM trends"
            onPress={() => {
              void local.refetch(true);
            }}
          />
        ) : null}
        {remote.error || remote.data?.unavailable.includes("bluesky") ? (
          <SettingsButton
            size="sm"
            tone="gray"
            label="Retry Bluesky topics"
            onPress={() => {
              void remote.refetch(true);
            }}
          />
        ) : null}
      </View>
    </View>
  );
}
