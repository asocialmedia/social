// Placeholder for the profile route while its header resolves.
//
// The geometry here is copied from profile-header.tsx on purpose: a skeleton
// only removes the loading flash if it occupies the same box the real content
// will, otherwise every block below it jumps when the data lands. Keep the two
// files in sync when the header changes.
//
// The back button stays interactive and the route mounts instantly, so the
// user can leave before the fetch resolves; only the profile body waits.
import { useRouter } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSkeletonPulse } from "@/components/feedback/use-skeleton-pulse";
import { FeedSkeleton } from "@/features/feed/components/feed-skeleton";
import {
  RailButton,
  RAIL_ICON_COLOR,
} from "@/features/gusts/components/rail-button";
import { ProfileTabs } from "@/features/profile/components/profile-tabs";
import { useAppTheme } from "@/theme";

import type { ProfileViewTab } from "../lib/profile-tab-memory";
import { ProfileTabSkeleton } from "./profile-tab-skeleton";

// Tabs are inert while loading: switching one here would fight the real
// screen's tab state the moment the profile resolves.
function noop() {
  // Tabs wait for the profile to load.
}

export function ProfileSkeleton({
  activeTab = "posts",
  tabs,
  source = "asm",
}: {
  activeTab?: ProfileViewTab;
  tabs?: ReactNode;
  source?: "asm" | "bluesky" | "mastodon";
}) {
  const router = useRouter();
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const pulse = useSkeletonPulse();
  const block = { backgroundColor: theme.dividerLine };

  return (
    <View style={[styles.root, { backgroundColor: theme.containerBg }]}>
      <Animated.View style={{ opacity: pulse }}>
        <View
          style={[
            styles.header,
            { borderBottomColor: "rgba(128,128,128,0.25)" },
          ]}
        >
          <View style={[styles.bannerWrap, { height: 112 + insets.top }]}>
            <View style={[styles.banner, block]} />
          </View>
          <View style={styles.content}>
            <View style={styles.avatarRow}>
              <View
                style={[
                  styles.avatarOverlap,
                  { borderColor: theme.containerBg },
                ]}
              >
                <View style={[styles.avatar, block]} />
              </View>
              <View style={styles.socials}>
                <View style={[styles.social, block]} />
                <View style={[styles.social, block]} />
                <View style={[styles.social, block]} />
              </View>
            </View>
            <View style={styles.identity}>
              <View style={styles.identityText}>
                <View style={[styles.name, block]} />
                <View style={[styles.handle, block]} />
              </View>
              <View style={styles.actions}>
                <View style={[styles.actionPill, block]} />
              </View>
            </View>
            <View style={styles.bio}>
              <View style={[styles.bioLine, styles.bioFull, block]} />
              <View style={[styles.bioLine, styles.bioPartial, block]} />
            </View>
            <View style={styles.metaRow}>
              <View style={[styles.meta, block]} />
            </View>
          </View>
        </View>
      </Animated.View>
      <View pointerEvents="none">
        {tabs ?? <ProfileTabs active={activeTab} onChange={noop} />}
      </View>
      {source === "asm" ? (
        <ProfileTabSkeleton tab={activeTab} />
      ) : (
        <FeedSkeleton count={2} source={source} />
      )}
      <View
        className="absolute"
        style={{ top: insets.top + 6, left: insets.left + 12 }}
      >
        <RailButton
          accessibilityLabel="Go back"
          size={40}
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace("/")
          }
        >
          <ArrowLeft color={RAIL_ICON_COLOR} size={20} />
        </RailButton>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  actionPill: {
    borderRadius: 9999,
    height: 32,
    width: 88,
  },
  actions: {
    alignItems: "flex-end",
    flexDirection: "column",
    gap: 8,
  },
  avatar: {
    borderRadius: 14,
    height: 80,
    width: 80,
  },
  avatarOverlap: {
    alignSelf: "flex-start",
    borderRadius: 18,
    borderWidth: 4,
    overflow: "hidden",
  },
  avatarRow: {
    alignItems: "flex-end",
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: -40,
  },
  banner: {
    height: "100%",
    width: "100%",
  },
  bannerWrap: { overflow: "hidden" },
  bio: { marginTop: 8 },
  bioFull: { width: "100%" },
  bioLine: {
    borderRadius: 4,
    height: 12,
    marginTop: 6,
  },
  bioPartial: { width: "62%" },
  content: { paddingHorizontal: 16 },
  handle: {
    borderRadius: 4,
    height: 10,
    marginTop: 8,
    width: 110,
  },
  header: { borderBottomWidth: 1 },
  identity: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 12,
    marginTop: 8,
  },
  identityText: { flex: 1, minWidth: 0 },
  meta: {
    borderRadius: 4,
    height: 10,
    width: 130,
  },
  metaRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    marginTop: 8,
    marginBottom: 14,
  },
  name: {
    borderRadius: 5,
    height: 16,
    width: "90%",
  },
  root: { flex: 1 },
  social: { borderRadius: 18, height: 32, width: 32 },
  socials: { flexDirection: "row", gap: 8, marginTop: 40, paddingBottom: 8 },
});
