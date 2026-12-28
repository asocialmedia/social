import type {
  CommunityChatRoom,
  CommunityChatThreadSummary,
} from "@asm/messages";
// oxlint-disable react/todo -- Requests retain visible loading and retry states in the drawer.
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import {
  ArrowLeft,
  ChevronRight,
  Clock,
  TrendingUp,
  FileText,
  Info,
  LockKeyhole,
  MessageCircle,
  Users,
  X,
} from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Animated,
  Easing,
  useWindowDimensions,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { MotionModal } from "@/components/surface/motion-modal";
import { panel3d } from "@/components/surface/recipes";
import { authClient } from "@/features/auth/lib/auth-client";
import { MobileBottomNav } from "@/features/home/components/mobile-bottom-nav";
import { surface3d, chip3d } from "@/features/messages/lib/message-recipes";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { resolveCommunityAccentColor } from "../lib/community-accents";
import { fetchCommunityChatChannels } from "../lib/community-chat-api";
import { communityChatUiEnabled } from "../lib/community-chat-features";
import {
  communityChatHref,
  communityPostsHref,
} from "../lib/community-section-links";
import { CommunityAvatar } from "./community-avatar";
import CommunityChannelShortcuts from "./community-channel-shortcuts";
import { CommunityControl } from "./community-control";

const EMPTY_THREADS: CommunityChatThreadSummary[] = [];

export function CommunityNavigationDrawer({
  about,
  people,
  active,
  accentColor,
  channels: availableChannels,
  channelId,
  communityName,
  avatarUrl,
  sort,
  onSort,
  onClose,
  slug,
  threadId,
  threads = EMPTY_THREADS,
  viewerId,
}: {
  about?: ReactNode;
  people?: ReactNode;
  active: "posts" | "chat";
  accentColor: string | null;
  channels?: CommunityChatRoom[];
  channelId?: string;
  communityName: string;
  avatarUrl: string | null;
  sort?: "top" | "new";
  onSort?: (sort: "top" | "new") => void;
  onClose: () => void;
  slug: string;
  threadId?: string | null;
  threads?: CommunityChatThreadSummary[];
  viewerId?: string;
}) {
  const router = useRouter();
  const [section, setSection] = useState<"about" | "people" | "navigation">(
    "navigation"
  );
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  const [closing, setClosing] = useState(false);
  const close = () => setClosing(true);
  const reduceMotion = useReducedMotion();
  const { width } = useWindowDimensions();
  // oxlint-disable-next-line react/hook-use-state -- A stable native animation value owns the entrance.
  const [entrance] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const animation = Animated.timing(entrance, {
      duration: reduceMotion ? 100 : 240,
      easing: closing ? Easing.in(Easing.cubic) : Easing.out(Easing.cubic),
      isInteraction: false,
      toValue: closing ? 0 : 1,
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished && closing) {
        onCloseRef.current();
      }
    });
    return () => animation.stop();
  }, [entrance, reduceMotion, closing]);
  const insets = useSafeAreaInsets();
  const { theme, isDark } = useAppTheme();
  const panel = panel3d(isDark);
  const track = surface3d(isDark);
  const chip = chip3d(isDark);
  const accent = resolveCommunityAccentColor(accentColor, isDark);
  const [channels, setChannels] = useState(availableChannels ?? []);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    availableChannels || !communityChatUiEnabled ? "ready" : "loading"
  );
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (availableChannels || !communityChatUiEnabled) {
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const result = await fetchCommunityChatChannels(slug, {
          apiBase: getApiBaseUrl(),
          cookie: await authClient.getCookie(),
        });
        if (!cancelled) {
          setChannels(result.channels);
          setStatus("ready");
        }
      } catch {
        if (!cancelled) {
          setStatus("error");
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Retry reloads this external request without changing the community.
  }, [availableChannels, slug, attempt]);

  const navigate = (path: `/a/${string}`) => {
    close();
    if (active === "chat") {
      router.replace(path);
    } else {
      router.push(path);
    }
  };
  const detailSection = section === "people" ? people : about;
  return (
    <MotionModal
      visible
      transparent
      animationType="fade"
      onRequestClose={() =>
        section === "navigation" ? close() : setSection("navigation")
      }
    >
      <View style={styles.scrim}>
        <Pressable
          accessibilityLabel="Close community sidebar"
          accessibilityRole="button"
          onPress={close}
          style={StyleSheet.absoluteFill}
        />
        <Animated.View
          accessibilityViewIsModal
          style={[
            styles.panel,
            {
              backgroundColor: panel.background,
              boxShadow: panel.shadows,
              borderColor: panel.border,
              width: Math.min(width - 44, 320),
              opacity: entrance,
              paddingBottom: insets.bottom + 96,
              paddingLeft: insets.left + 12,
              paddingTop: insets.top,
              transform: [
                {
                  translateX: entrance.interpolate({
                    inputRange: [0, 1],
                    outputRange: [
                      reduceMotion ? 0 : -Math.min(width - 44, 320),
                      0,
                    ],
                  }),
                },
              ],
            },
          ]}
        >
          <View style={styles.heading}>
            {section === "navigation" ? (
              <>
                <CommunityAvatar
                  community={{
                    name: communityName,
                    avatarUrl,
                    slug,
                    accentColor,
                  }}
                  size={32}
                />
                <Text
                  accessibilityRole="header"
                  numberOfLines={1}
                  style={[styles.title, { flex: 1, color: theme.inputText }]}
                >
                  {communityName}
                </Text>
              </>
            ) : (
              <>
                <IconButton3D
                  icon={ArrowLeft}
                  iconSize={19}
                  size={38}
                  accessibilityLabel="Back to navigation"
                  onPress={() => setSection("navigation")}
                />
                <Text
                  accessibilityRole="header"
                  style={{
                    flex: 1,
                    color: theme.inputText,
                    fontFamily: "SofiaProBold",
                    fontSize: 18,
                  }}
                >
                  {section === "people" ? "People" : "About"}
                </Text>
              </>
            )}
            <IconButton3D
              icon={X}
              size={38}
              iconSize={19}
              accessibilityLabel="Close community sidebar"
              onPress={close}
            />
          </View>
          {section === "navigation" ? (
            <View
              style={[
                styles.sections,
                { backgroundColor: track.background, boxShadow: track.shadows },
              ]}
            >
              {(["posts", "chat"] as const).map((key) => {
                if (key === "chat" && !communityChatUiEnabled) {
                  return null;
                }
                const selected = active === key;
                const Icon = key === "posts" ? FileText : MessageCircle;
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="link"
                    accessibilityState={{ selected }}
                    style={[
                      styles.tab,
                      selected && {
                        backgroundColor: isDark ? chip.background : "#ffffff",
                        boxShadow: chip.shadows,
                      },
                    ]}
                    onPress={() => {
                      if (selected && !threadId) {
                        close();
                        return;
                      }
                      navigate(
                        key === "posts"
                          ? communityPostsHref(viewerId, slug)
                          : communityChatHref(viewerId, slug, channelId)
                      );
                    }}
                  >
                    <Icon
                      size={16}
                      color={selected ? accent : theme.dividerText}
                    />
                    <Text
                      style={[
                        styles.label,
                        {
                          color: selected ? theme.inputText : theme.dividerText,
                          fontFamily: selected ? "SofiaProBold" : "SofiaProMed",
                        },
                      ]}
                    >
                      {key === "posts" ? "Posts" : "Dens"}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          <ScrollView
            key={section}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
          >
            {section === "navigation" ? (
              <>
                {active === "posts" && onSort ? (
                  <>
                    <Text
                      accessibilityRole="header"
                      style={[styles.eyebrow, { color: theme.dividerText }]}
                    >
                      Sort posts
                    </Text>
                    {(["new", "top"] as const).map((value) => {
                      const Icon = value === "new" ? Clock : TrendingUp;
                      return (
                        <CommunityControl
                          key={value}

                          selected={sort === value}

                          onPress={() => {
                            onSort(value);
                            close();
                          }}
                        >
                          <Icon
                            size={16}
                            color={sort === value ? accent : theme.dividerText}
                          />
                          <Text
                            style={[styles.label, { color: theme.inputText }]}
                          >
                            {value === "new" ? "New" : "Top"}
                          </Text>
                        </CommunityControl>
                      );
                    })}
                  </>
                ) : null}
                {communityChatUiEnabled ? (
                  <CommunityChannelShortcuts
                    activeChannelId={threadId ? undefined : channelId}
                    channels={availableChannels ?? channels}
                    error={status === "error"}
                    loading={status === "loading"}
                    onOpenChannel={(href) => navigate(href)}
                    onRetry={() => {
                      setStatus("loading");
                      setAttempt((value) => value + 1);
                    }}
                    selectedAccent={accent}
                    slug={slug}
                  />
                ) : null}
                {threads.length ? (
                  <View
                    style={[
                      styles.threads,
                      { borderTopColor: theme.cardBorder },
                    ]}
                  >
                    <Text
                      style={[styles.eyebrow, { color: theme.dividerText }]}
                    >
                      Threads
                    </Text>
                    {threads.map((thread) => (
                      <CommunityControl
                        key={thread.room.id}
                        link
                        selected={thread.room.id === threadId}

                        onPress={() =>
                          navigate(
                            `/a/${slug}/chat/${channelId}/threads/${thread.room.id}`
                          )
                        }
                      >
                        {thread.room.visibility === "PRIVATE" ? (
                          <LockKeyhole color={accent} size={16} />
                        ) : (
                          <MessageCircle color={accent} size={16} />
                        )}
                        <Text
                          numberOfLines={2}
                          style={[
                            styles.channelName,
                            {
                              color: theme.inputText,
                              lineHeight: 18,
                              paddingVertical: 5,
                            },
                          ]}
                        >
                          {thread.room.name}
                        </Text>
                      </CommunityControl>
                    ))}
                  </View>
                ) : null}
                {about || people ? (
                  <View
                    style={[
                      styles.links,
                      {
                        backgroundColor: isDark ? "#242424" : "#ffffff",
                        boxShadow: track.shadows,
                        borderColor: track.border,
                      },
                    ]}
                  >
                    {about ? (
                      <CommunityControl
                        label="About this community"

                        onPress={() => setSection("about")}
                      >
                        <Info size={16} color={theme.dividerText} />
                        <Text
                          style={[styles.label, { color: theme.inputText }]}
                        >
                          About this community
                        </Text>
                        <View style={{ flex: 1 }} />
                        <ChevronRight size={16} color={theme.dividerText} />
                      </CommunityControl>
                    ) : null}
                    {people ? (
                      <CommunityControl
                        label="People"

                        onPress={() => setSection("people")}
                      >
                        <Users size={16} color={theme.dividerText} />
                        <Text
                          style={[styles.label, { color: theme.inputText }]}
                        >
                          People
                        </Text>
                        <View style={{ flex: 1 }} />
                        <ChevronRight size={16} color={theme.dividerText} />
                      </CommunityControl>
                    ) : null}
                  </View>
                ) : null}
              </>
            ) : (
              detailSection
            )}
          </ScrollView>
        </Animated.View>
        <LinearGradient
          pointerEvents="none"
          colors={
            isDark
              ? ["rgba(23,23,23,0)", "rgba(23,23,23,0.92)"]
              : ["rgba(243,244,246,0)", "rgba(243,244,246,0.94)"]
          }
          style={{
            bottom: 0,
            height: 108 + insets.bottom,
            left: 0,
            position: "absolute",
            right: 0,
          }}
        />
        <MobileBottomNav hidden={closing} sidebar onNavigate={close} />
      </View>
    </MotionModal>
  );
}

const styles = StyleSheet.create({
  channelName: {
    flex: 1,
    fontFamily: "SofiaProReg",
    fontSize: 14,
    lineHeight: 20,
  },
  eyebrow: {
    fontFamily: "SofiaProBold",
    fontSize: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  heading: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 60,
    gap: 8,
  },
  label: { fontFamily: "SofiaProBold", fontSize: 14 },
  panel: {
    borderBottomRightRadius: 16,
    borderColor: "transparent",
    borderRightWidth: StyleSheet.hairlineWidth,
    borderTopRightRadius: 16,
    bottom: 0,
    left: 0,
    maxWidth: 320,
    paddingRight: 12,
    position: "absolute",
    top: 0,
  },
  // ScrollView clips the outer bevel when a control touches either edge.
  scroll: { flex: 1, marginHorizontal: -4 },
  scrollContent: { paddingHorizontal: 4, paddingVertical: 3 },
  scrim: { backgroundColor: "rgba(0,0,0,0.35)", flex: 1 },
  sections: {
    flexDirection: "row",
    borderRadius: 12,
    padding: 4,
    marginBottom: 4,
  },
  tab: {
    flex: 1,
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 36,
    borderRadius: 8,
  },
  links: { marginTop: 16, borderRadius: 16, borderWidth: 1, padding: 3 },
  threads: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 12 },
  title: { fontFamily: "SofiaProBold", fontSize: 14 },
});
