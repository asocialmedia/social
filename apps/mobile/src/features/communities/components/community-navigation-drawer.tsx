import type { CommunityPostFilters } from "@asm/db/communities";
import type {
  CommunityChatRoom,
  CommunityChatThreadSummary,
} from "@asm/messages";
import { useRouter } from "expo-router";
import {
  ArrowLeft,
  ChevronRight,
  Image as ImageIcon,
  Video,
  Link2,
  FileText,
  Info,
  LockKeyhole,
  MessageCircle,
  Users,
  X,
} from "lucide-react-native";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { IconButton3D } from "@/components/surface/icon-button-3d";
// oxlint-disable react/todo -- Requests retain visible loading and retry states in the drawer.
import { useSidebarBack } from "@/components/surface/sidebar-reveal";
import { authClient } from "@/features/auth/lib/auth-client";
import { surface3d } from "@/features/messages/lib/message-recipes";
import { segmentKey } from "@/features/search/components/spotlight-recipes";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { resolveCommunityAccentColor } from "../lib/community-accents";
import { fetchCommunityChatChannels } from "../lib/community-chat-api";
import { communityChatUiEnabled } from "../lib/community-chat-features";
import {
  communityChatHref,
  communityFeedViewHref,
  communityPostsHref,
} from "../lib/community-section-links";
import { CommunityAvatar } from "./community-avatar";
import CommunityChannelShortcuts from "./community-channel-shortcuts";
import { CommunityControl } from "./community-control";

const FEED_VIEWS = [
  { icon: FileText, label: "All posts", type: "all" },
  { icon: ImageIcon, label: "Images", type: "images" },
  { icon: Video, label: "Videos", type: "videos" },
  { icon: Link2, label: "Links", type: "links" },
] as const;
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
  feedType,
  onFeedType,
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
  feedType?: CommunityPostFilters["type"];
  onFeedType?: (type: CommunityPostFilters["type"]) => void;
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
  const close = onClose;
  useSidebarBack(true, () => {
    if (section === "navigation") {
      close();
    } else {
      setSection("navigation");
    }
  });
  const insets = useSafeAreaInsets();
  const { theme, isDark } = useAppTheme();
  const track = surface3d(isDark);
  const chip = segmentKey(isDark, "neutral");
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
    <View
      style={{
        flex: 1,
        paddingBottom: insets.bottom + 16,
        paddingLeft: insets.left + 12,
        paddingRight: 20,
        paddingTop: insets.top,
      }}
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
            <View className="min-w-0 flex-1">
              <Text
                accessibilityRole="header"
                numberOfLines={1}
                style={[styles.title, { color: theme.inputText }]}
              >
                {communityName}
              </Text>
              <Text
                className="font-sofiaProSoft text-[11px]"
                numberOfLines={1}
                style={{ color: theme.dividerText }}
              >
                a/{slug}
              </Text>
            </View>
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
      {section === "navigation" && communityChatUiEnabled ? (
        <View
          style={[
            styles.sections,
            {
              backgroundColor: track.background,
              borderColor: track.border,
              borderWidth: 1,
              boxShadow: track.shadows,
            },
          ]}
        >
          {(["posts", "chat"] as const).map((key) => {
            const selected = active === key;
            const Icon = key === "posts" ? FileText : MessageCircle;
            return (
              <Pressable
                key={key}
                accessibilityRole="link"
                accessibilityState={{ selected }}
                style={styles.tab}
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
                {selected ? (
                  <Gradient3D
                    radius={8}
                    colors={chip.colors}
                    shadows={chip.shadows}
                    style={StyleSheet.absoluteFill}
                  />
                ) : null}
                <Icon size={16} color={selected ? accent : theme.dividerText} />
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
            <Text
              accessibilityRole="header"
              style={[styles.eyebrow, { color: theme.dividerText }]}
            >
              Feed
            </Text>
            {FEED_VIEWS.map(({ icon: Icon, type, label }) => {
              const selected = active === "posts" && feedType === type;
              return (
                <CommunityControl
                  key={type}
                  label={label}
                  link
                  selected={selected}
                  onPress={() => {
                    if (onFeedType) {
                      onFeedType(type);
                      close();
                    } else {
                      navigate(communityFeedViewHref(viewerId, slug, type));
                    }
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
                        color: theme.inputText,
                        fontFamily: selected ? "SofiaProBold" : "SofiaProMed",
                      },
                    ]}
                  >
                    {label}
                  </Text>
                </CommunityControl>
              );
            })}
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
                style={[styles.threads, { borderTopColor: theme.cardBorder }]}
              >
                <Text style={[styles.eyebrow, { color: theme.dividerText }]}>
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
                style={[styles.links, { borderTopColor: theme.cardBorder }]}
              >
                {about ? (
                  <CommunityControl
                    label="About this community"

                    onPress={() => setSection("about")}
                  >
                    <Info size={16} color={theme.dividerText} />
                    <Text style={[styles.label, { color: theme.inputText }]}>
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
                    <Text style={[styles.label, { color: theme.inputText }]}>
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
    </View>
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
  label: { flexShrink: 1, fontFamily: "SofiaProMed", fontSize: 14 },
  // ScrollView clips the outer bevel when a control touches either edge.
  scroll: { flex: 1, marginHorizontal: -4 },
  scrollContent: { paddingHorizontal: 4, paddingVertical: 3 },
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
  links: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  threads: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 12 },
  title: { fontFamily: "SofiaProBold", fontSize: 14 },
});
