import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Animated } from "react-native";
import type { NativeSyntheticEvent, NativeScrollEvent } from "react-native";

import type { FeedTabDef } from "@/features/feed/components/feed-tabs";
import { FeedTabs } from "@/features/feed/components/feed-tabs";
import { useAppTheme } from "@/theme";

import { shouldPinTabs } from "../lib/profile-feed-rows";
import type { ProfileViewTab } from "../lib/profile-tab-memory";

const TABS = [
  { label: "Posts", value: "posts" },
  { label: "Gusts", value: "gusts" },
  { label: "Responses", value: "responses" },
  { label: "Eddies", value: "eddies" },
  { label: "Amplified", value: "amplified" },
  { label: "Media", value: "media" },
] as const satisfies readonly { label: string; value: ProfileViewTab }[];

const NETWORK_INDICATORS = {
  bluesky: ["#159dff", "#0866df"],
  mastodon: ["#6364ff", "#563acc"],
} as const;

export function ProfileTabStrip<T extends string>({
  active,
  onChange,
  tabs,
  source,
}: {
  active: T;
  onChange: (tab: T) => void;
  tabs: readonly FeedTabDef<T>[];
  source?: keyof typeof NETWORK_INDICATORS;
}) {
  return (
    <FeedTabs
      active={active}
      onChange={onChange}
      scrollable
      tabs={tabs}
      indicatorColors={source ? NETWORK_INDICATORS[source] : undefined}
    />
  );
}

export function ProfileTabs({
  active,
  onChange,
}: {
  active: ProfileViewTab;
  onChange: (tab: ProfileViewTab) => void;
}) {
  return <ProfileTabStrip active={active} onChange={onChange} tabs={TABS} />;
}

// Measure the tab offset because the banner, bio and safe area vary per profile.
export function usePinnedProfileTabs(
  tab: string,
  tabsRestingY: number | null,
  stickyTop: number,
  tabs: ReactNode
) {
  const { theme } = useAppTheme();
  const [pinState, setPinState] = useState<{
    pinned: boolean;
    tab: string;
  }>({ pinned: false, tab });
  const stickyOpacity = useMemo(() => new Animated.Value(0), []);
  const tabsPinned = pinState.tab === tab && pinState.pinned;

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const nextPinned = shouldPinTabs(
        event.nativeEvent.contentOffset.y,
        tabsRestingY,
        stickyTop
      );
      setPinState((current) =>
        current.pinned === nextPinned && current.tab === tab
          ? current
          : { pinned: nextPinned, tab }
      );
    },
    [stickyTop, tab, tabsRestingY]
  );

  useEffect(() => {
    Animated.timing(stickyOpacity, {
      duration: 140,
      toValue: tabsPinned ? 1 : 0,
      useNativeDriver: true,
    }).start();
  }, [stickyOpacity, tabsPinned]);

  const pinnedTabs = tabs ? (
    <Animated.View
      accessibilityElementsHidden={!tabsPinned}
      importantForAccessibility={tabsPinned ? "auto" : "no-hide-descendants"}
      pointerEvents={tabsPinned ? "auto" : "none"}
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        zIndex: 20,
        backgroundColor: theme.containerBg,
        paddingTop: stickyTop,
        opacity: stickyOpacity,
      }}
    >
      {tabs}
    </Animated.View>
  ) : null;
  return { tabsPinned, handleScroll, pinnedTabs };
}
