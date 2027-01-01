import { weaveTrendingItems } from "@asm/ui/lib/sidebar-trends";
import { useRouter } from "expo-router";
import { Flame, Hash, RefreshCw, Rss, TrendingUp } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { SidebarSkeleton } from "@/components/feedback/sidebar-skeleton";
import { metaChip } from "@/components/surface/recipes";
import { useTrends } from "@/features/explore/components/explore-trends";
import type { Trends } from "@/features/explore/lib/trends";
import { trendLink } from "@/features/explore/lib/trends";
import { ExternalSourceIcon } from "@/features/feed/components/mastodon-icon";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { SettingsCard } from "@/features/settings/components/settings-ui";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { useAppTheme } from "@/theme";

import { formatNumber, getAuraFlameStyle } from "./profile-utils";
import { UserBadge } from "./user-badge";

type Trend = Trends["items"][number];

function TrendMark({ item }: { item: Trend }) {
  const { isDark } = useAppTheme();
  const chip = metaChip(isDark);
  if (item.type === "mention" || item.type === "aura") {
    return (
      <UserAvatar size={32} url={item.avatarUrl} username={item.username} />
    );
  }
  let icon = <Hash color={chip.color} size={14} />;
  if (item.type === "bluesky_topic") {
    icon = <ExternalSourceIcon source="bluesky" />;
  }
  if (item.type === "coverage_topic") {
    icon =
      item.source === "rss" ? (
        <Rss size={16} color="#f97316" />
      ) : (
        <ExternalSourceIcon source="mastodon" />
      );
  }
  return (
    <View
      className="size-8 items-center justify-center rounded-full"
      style={{
        backgroundColor: chip.background,
        boxShadow: chip.shadows,
        borderWidth: 1,
        borderColor: chip.border,
      }}
    >
      {icon}
    </View>
  );
}

function TrendRow({ item, onClose }: { item: Trend; onClose: () => void }) {
  const { theme } = useAppTheme();
  const router = useRouter();
  const link = trendLink(item);
  const person = item.type === "mention" || item.type === "aura" ? item : null;
  const color = getAuraFlameStyle(item.type === "aura" ? item.aura : 0);
  let { context } = link;
  if (item.type === "hashtag") {
    context = `${formatNumber(item.count)} ${item.count === 1 ? "post" : "posts"}`;
  }
  if (item.type === "mention") {
    context = `@${item.username} · ${formatNumber(item.count)} ${item.count === 1 ? "mention" : "mentions"}`;
  }
  if (item.type === "bluesky_topic") {
    context = item.description || "Trending on Bluesky";
  }
  return (
    <Pressable
      accessibilityHint={link.kind === "topic" ? "Opens in browser" : undefined}
      accessibilityRole="link"
      className="min-h-12 flex-row items-center gap-2.5 px-2 py-1.5 active:opacity-60"
      onPress={() => {
        if (link.kind === "topic") {
          void openExternalUrl(link.target);
          return;
        }
        onClose();
        if (link.kind === "user") {
          router.push({
            pathname: "/users/[username]",
            params: { username: link.target },
          });
        } else {
          router.push({
            pathname: "/hashtag/[tag]",
            params: { tag: link.target },
          });
        }
      }}
    >
      <TrendMark item={item} />
      <View className="flex-1">
        <View className="flex-row items-center gap-1">
          <Text
            className="font-sofiaProSoftMed shrink text-sm"
            style={{ color: theme.inputText }}
            numberOfLines={1}
          >
            {person?.displayName || link.label}
          </Text>
          {person ? (
            <UserBadge compact badge={person.badge} badges={person.badges} />
          ) : null}
        </View>
        {item.type === "aura" ? (
          <View className="flex-row items-center gap-1">
            <Text
              className="font-sofiaProSoft shrink text-xs"
              style={{ color: theme.dividerText }}
              numberOfLines={1}
            >
              @{item.username}
            </Text>
            <Flame
              size={12}
              color={color.color}
              fill={color.filled ? color.color : "none"}
            />
            <Text
              className="font-sofiaProSoft text-xs"
              style={{ color: theme.dividerText }}
            >
              {formatNumber(item.aura)} aura
            </Text>
          </View>
        ) : (
          <Text
            numberOfLines={1}
            className="font-sofiaProSoft text-xs"
            style={{ color: theme.dividerText }}
          >
            {context}
          </Text>
        )}
      </View>
    </Pressable>
  );
}

export function HomeSidebarTrends({ onClose }: { onClose: () => void }) {
  const network = useNetworkSettings();
  const scope = JSON.stringify([network.viewer, network.scope, network.locale]);
  const local = useTrends("asm", scope);
  const remote = useTrends("bluesky", scope);
  const { theme } = useAppTheme();
  const rows = weaveTrendingItems(
    local.data?.items.filter(
      (item) => item.type === "hashtag" || item.type === "mention"
    ) ?? [],
    remote.data?.items.filter((item) => "topic" in item) ?? []
  );
  const leaders = local.data?.topAura ?? [];
  const pending = local.loading || remote.loading;
  const loadingTopics =
    !rows.length &&
    ((local.loading && !local.data) || (remote.loading && !remote.data));
  const loadingLeaders = local.loading && !local.data;
  const error = local.error || remote.error;
  const refresh = () => {
    void local.refetch(true);
    void remote.refetch(true);
  };
  return (
    <SettingsCard padded={false} style={{ padding: 8 }}>
      <View className="flex-row items-center gap-2 px-2">
        <TrendingUp color={theme.dividerText} size={16} />
        <Text
          accessibilityRole="header"
          className="font-sofiaProSoftBold flex-1 text-sm"
          style={{ color: theme.inputText }}
        >
          Trending
        </Text>
        <Pressable
          accessibilityLabel="Refresh trending"
          accessibilityRole="button"
          accessibilityState={{ busy: pending, disabled: pending }}
          disabled={pending}
          hitSlop={6}
          className="size-7 items-center justify-center"
          onPress={refresh}
        >
          <RefreshCw
            color={theme.dividerText}
            size={14}
            opacity={pending ? 0.4 : 1}
          />
        </Pressable>
      </View>
      {!pending && !rows.length && !leaders.length ? (
        <Text
          className="font-sofiaProSoft px-2 py-3 text-sm"
          style={{ color: theme.dividerText }}
        >
          {error
            ? "Couldn’t load trending topics. Tap refresh to retry."
            : "No trending topics are available right now."}
        </Text>
      ) : null}
      {loadingTopics ? <SidebarSkeleton section="topics" /> : null}
      {rows.map((item) => (
        <TrendRow
          key={`${item.type}:${trendLink(item).target}`}
          item={item}
          onClose={onClose}
        />
      ))}
      {leaders.length || loadingLeaders ? (
        <View
          className="mt-2 flex-row items-center gap-2 border-t px-2 pt-2 pb-1"
          style={{ borderColor: theme.cardBorder }}
        >
          <Flame size={16} color="#ef4444" fill="#ef4444" />
          <Text
            accessibilityRole="header"
            className="font-sofiaProSoftBold text-sm"
            style={{ color: theme.inputText }}
          >
            Top Aura
          </Text>
        </View>
      ) : null}
      {loadingLeaders ? <SidebarSkeleton section="leaders" /> : null}
      {leaders.map((item) => (
        <TrendRow key={item.username} item={item} onClose={onClose} />
      ))}
    </SettingsCard>
  );
}
