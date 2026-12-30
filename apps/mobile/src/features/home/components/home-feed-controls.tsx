import {
  followingFleetAvatars,
  homeFeedTabs,
} from "@asm/ui/lib/home-feed-controls";
import type { DiscoveryFleetFeed } from "@asm/ui/lib/home-feed-controls";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { SidebarButton } from "@/components/surface/sidebar-button";
import { authClient } from "@/features/auth/lib/auth-client";
import { DiscoveryTabs } from "@/features/feed/components/discovery-tabs";
import { feedCache } from "@/features/feed/state/feed-store";
import type { HomeTab } from "@/features/feed/state/tab-store";
import {
  HEADER_ACTION_SIZE,
  HEADER_HORIZONTAL_PADDING,
} from "@/features/home/lib/header-layout";
import { fetchProfileUserList } from "@/features/profile/lib/profile-api";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

const peopleCache = new Map<
  string,
  {
    fetchedAt: number;
    people: Awaited<ReturnType<typeof fetchProfileUserList>>;
  }
>();

function FollowingAvatar({
  person,
  index,
}: {
  person: ReturnType<typeof followingFleetAvatars>[number];
  index: number;
}) {
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(withTiming(1, { duration: 180 + index * 35 }));
  }, [index, progress]);
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ translateY: reducedMotion ? 0 : (1 - progress.get()) * 6 }],
  }));
  return (
    <Animated.View
      testID={`home-following-avatar-${person.id}`}
      style={[{ marginLeft: index ? -9 : 0, zIndex: 3 - index }, animatedStyle]}
    >
      <UserAvatar
        radius={6}
        size={22}
        seed={person.id}
        url={person.avatarUrl}
      />
    </Animated.View>
  );
}

function FollowingAvatars({ userId }: { userId: string }) {
  const apiBase = getApiBaseUrl();
  const key = `${apiBase}:${userId}`;
  const [people, setPeople] = useState(
    () => peopleCache.get(key)?.people ?? []
  );
  const [, update] = useState(0);
  useEffect(
    () =>
      feedCache.subscribe((changed) => {
        if (!changed || changed.has(`following:${userId}`)) {
          update((value) => value + 1);
        }
      }),
    [userId]
  );
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const cached = peopleCache.get(key);
        const next =
          cached && Date.now() - cached.fetchedAt < 60_000
            ? cached.people
            : await fetchProfileUserList(userId, "following", {
                apiBase,
                cookie: await authClient.getCookie(),
              });
        if (!cancelled) {
          peopleCache.set(key, { fetchedAt: Date.now(), people: next });
          if (peopleCache.size > 4) {
            peopleCache.delete(peopleCache.keys().next().value ?? "");
          }
          setPeople(next);
        }
      } catch {
        // Cached avatars remain usable while the network is unavailable.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiBase, key, userId]);
  const avatars = followingFleetAvatars(
    feedCache.get(`following:${userId}`).pages.flat(),
    people
  );
  return (
    <View style={styles.stack} pointerEvents="none">
      {avatars.map((person, index) => (
        <FollowingAvatar key={person.id} person={person} index={index} />
      ))}
    </View>
  );
}

export function HomeFeedControls({
  active,
  discovery,
  onChange,
  onOpenSidebar,
  userId,
}: {
  active: HomeTab;
  discovery: DiscoveryFleetFeed;
  onChange: (tab: HomeTab) => void;
  onOpenSidebar: () => void;
  userId?: string;
}) {
  const { theme } = useAppTheme();
  const tabs = homeFeedTabs(discovery);
  return (
    // Mirror the Search column on the left to keep the tabs centered.
    <View
      renderToHardwareTextureAndroid
      style={[
        styles.row,
        {
          backgroundColor: theme.containerBg,
          borderBottomColor: theme.cardBorder,
        },
      ]}
    >
      <View style={styles.side} />
      <View collapsable={false} style={styles.tabs}>
        <DiscoveryTabs<HomeTab>
          active={active}
          tabs={tabs}
          bordered={false}
          labelTestID="home-discovery-label"
          onChange={onChange}
          onDiscoveryChange={onChange}
          activeAccessory={
            active === "following" && userId ? (
              <FollowingAvatars key={userId} userId={userId} />
            ) : null
          }
        />
      </View>
      <View style={styles.side}>
        <SidebarButton
          accessibilityLabel="Home sidebar"
          size={HEADER_ACTION_SIZE}
          onPress={onOpenSidebar}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // The home composer slides under this row, so it is lifted and filled like
  // FeedTabs' strip (zIndex only; elevation would draw a shadow on Android).
  row: {
    alignItems: "center",
    borderBottomWidth: 1,
    flexDirection: "row",
    paddingHorizontal: HEADER_HORIZONTAL_PADDING,
    position: "relative",
    zIndex: 10,
  },
  // Leave space for the ring and hit slop outside the raised tab strip.
  side: { alignItems: "flex-end", width: HEADER_ACTION_SIZE + 6 },
  tabs: { flex: 1, minWidth: 0 },
  stack: { flexDirection: "row", marginLeft: 3 },
});
