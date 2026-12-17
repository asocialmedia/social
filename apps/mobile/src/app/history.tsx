import { networkPostAllowed } from "@asm/protocols/discovery";
import { useIsFocused, useRouter } from "expo-router";
import { ChevronLeft, RefreshCw } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  FlatList,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { z } from "zod";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { BlueskyPostCard } from "@/features/feed/components/bluesky-post-card";
import { FeedSkeleton } from "@/features/feed/components/feed-skeleton";
import { ManagedPostCard } from "@/features/feed/components/managed-post-card";
import { ShareSheet } from "@/features/feed/components/share-sheet";
import { normalizePostsData } from "@/features/feed/lib/feed-types";
import type { FeedPost } from "@/features/feed/lib/feed-types";
import { networkRequest } from "@/features/network/lib/network-api";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { useProtocolResource } from "@/features/network/state/use-protocol-resource";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

const historySchema = z.object({
  posts: z.array(
    z.custom<FeedPost>((value) =>
      Boolean(
        value &&
        typeof value === "object" &&
        "id" in value &&
        typeof value.id === "string"
      )
    )
  ),
});
export default function HistoryRoute() {
  const focused = useIsFocused();
  const network = useNetworkSettings();
  const { theme } = useAppTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [sharePost, setSharePost] = useState<FeedPost | null>(null);
  const query = useProtocolResource(
    `post-history:${network.viewer}:${network.scope}`,
    async (signal) =>
      historySchema.parse(
        await networkRequest("/api/posts/history", { signal })
      ),
    focused && network.viewer !== "guest" && network.ready
  );
  const posts = useMemo(
    () =>
      normalizePostsData(query.data?.posts ?? []).filter((post) =>
        networkPostAllowed(
          post,
          network.settings.preferences,
          network.settings.topicScope
        )
      ),
    [query.data, network.settings.preferences, network.settings.topicScope]
  );
  // Web's history card refetches every 30s; the route mirrors that while a
  // signed-in viewer has it open.
  const refetchHistory = query.refetch;
  useEffect(() => {
    if (!focused || network.viewer === "guest" || !network.ready) {
      return;
    }
    const timer = setInterval(() => {
      if (AppState.currentState === "active") {
        void refetchHistory();
      }
    }, 30_000);
    return () => clearInterval(timer);
  }, [focused, network.ready, network.viewer, refetchHistory]);
  const renderItem = useCallback(
    ({ item }: { item: FeedPost }) =>
      item.external ? (
        <BlueskyPostCard onShare={setSharePost} post={item.external} />
      ) : (
        <ManagedPostCard
          post={item}
          onChanged={() => {
            if (AppState.currentState === "active") {
              void refetchHistory();
            }
          }}
        />
      ),
    [refetchHistory]
  );
  return (
    <View
      style={{
        backgroundColor: theme.containerBg,
        flex: 1,
        paddingTop: insets.top,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 16,
          paddingVertical: 10,
          gap: 12,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: theme.cardBorder,
        }}
      >
        <IconButton3D
          accessibilityLabel="Back"
          icon={ChevronLeft}
          size={40}
          iconSize={21}
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace("/")
          }
        />
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          style={{
            flex: 1,
            textAlign: "center",
            fontFamily: "SofiaProBold",
            fontSize: 18,
            color: theme.inputText,
          }}
        >
          Recently viewed
        </Text>
        <View style={{ width: 40, alignItems: "center" }}>
          {network.viewer !== "guest" &&
            (query.loading ? (
              <ActivityIndicator
                accessibilityLabel="Refreshing history"
                color="#ff9500"
              />
            ) : (
              <IconButton3D
                accessibilityLabel="Refresh history"
                icon={RefreshCw}
                size={40}
                iconSize={18}
                onPress={() => {
                  void refetchHistory();
                }}
              />
            ))}
        </View>
      </View>
      {network.viewer === "guest" ? (
        <View style={{ padding: 16 }}>
          <SettingsButton
            label="Sign in to see your history"
            onPress={() => router.push("/login")}
          />
        </View>
      ) : null}
      {query.error ? (
        <Text style={{ color: theme.dividerText, padding: 16 }}>
          Couldn&apos;t load your history. Tap refresh to retry.
        </Text>
      ) : null}
      <FlatList
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        data={posts}
        keyExtractor={(post) => post.id}
        contentContainerStyle={{
          paddingTop: 8,
          paddingBottom: insets.bottom + 16,
        }}
        renderItem={renderItem}
        ListEmptyComponent={
          (network.viewer !== "guest" &&
            !query.error &&
            (query.loading ? (
              <FeedSkeleton count={3} />
            ) : (
              <Text className="p-4" style={{ color: theme.dividerText }}>
                No recently viewed posts.
              </Text>
            ))) ||
          undefined
        }
      />
      <ShareSheet onClose={() => setSharePost(null)} post={sharePost} />
    </View>
  );
}

export { RouteErrorBoundary as ErrorBoundary } from "@/components/feedback/route-error-boundary";
