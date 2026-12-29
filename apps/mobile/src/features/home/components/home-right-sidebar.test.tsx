import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

let signedIn = true;
const actions = new Map<string, () => void>();
const push = mock();
const refetch = mock();
function Surface({
  accessibilityLabel,
  children,
  label,
  onPress,
}: {
  accessibilityLabel?: string;
  children?: ReactNode;
  label?: string;
  onPress?: () => void;
}) {
  if (onPress) {
    actions.set(
      accessibilityLabel ?? label ?? renderToStaticMarkup(children),
      onPress
    );
  }
  return <span>{label ?? children}</span>;
}

mock.module("react-native", () => ({
  Pressable: Surface,
  ScrollView: Surface,
  Text: Surface,
  View: Surface,
}));
mock.module("expo-router", () => ({ useRouter: () => ({ push }) }));
mock.module("expo-image", () => ({ Image: () => "Rendered image" }));
mock.module("lucide-react-native", () => ({
  Eye: Surface,
  Flame: Surface,
  Hash: Surface,
  History: Surface,
  MessageCircle: Surface,
  RefreshCw: Surface,
  Rss: Surface,
  Search: Surface,
  X: Surface,
  ShieldAlert: Surface,
  TrendingUp: Surface,
}));
mock.module("@/theme", () => ({ useAppTheme: () => ({ theme: {} }) }));
mock.module("@/lib/interaction/open-url", () => ({ openExternalUrl: mock() }));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://example.com",
}));
mock.module("@/components/feedback/spinner-3d", () => ({ Spinner3D: Surface }));
mock.module("@/components/avatar/user-avatar", () => ({ UserAvatar: Surface }));
mock.module("@/components/surface/recipes", () => ({
  metaChip: () => ({}),
  premiumInput: () => ({}),
}));
mock.module("@/features/home/components/user-badge", () => ({
  UserBadge: Surface,
}));
mock.module("react-native-safe-area-context", () => ({
  SafeAreaView: Surface,
}));
mock.module("@/components/surface/icon-button-3d", () => ({
  IconButton3D: Surface,
}));
mock.module("@/features/search/state/search-store", () => ({
  useSearchStore: {},
}));
mock.module("@/features/settings/components/settings-ui", () => ({
  SettingsCard: Surface,
  SettingsButton: Surface,
  SettingsDialogIcon: Surface,
}));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user: signedIn ? { id: "viewer" } : null }),
}));
mock.module("@/features/network/state/use-network-settings", () => ({
  useNetworkSettings: () => ({}),
}));
mock.module("@/features/feed/components/mastodon-icon", () => ({
  ExternalSourceIcon: Surface,
}));
mock.module("@/features/feed/components/feed-source-menu", () => ({
  FeedSourceMenu: ({
    following,
    sidebar,
  }: {
    following: boolean;
    sidebar: boolean;
  }) => (sidebar && following ? "Following controls" : "Feed controls"),
}));
mock.module("@/features/network/components/discovery-suggestions", () => ({
  DiscoverySuggestions: () => "Who to follow",
}));
mock.module("@/features/explore/components/explore-trends", () => ({
  useTrends: (source: string) => ({
    refetch,
    data:
      source === "asm"
        ? {
            items: [{ type: "hashtag", hashtag: "photography", count: 2 }],
            topAura: [{ type: "aura", username: "ivy", aura: 500 }],
          }
        : { items: [{ type: "bluesky_topic", topic: "Night sky" }] },
  }),
}));
mock.module("@/features/feed/state/use-post-history", () => ({
  usePostHistory: () => ({
    network: { ready: true },
    query: {},
    posts: [
      { id: "post1", content: "Visited post" },
      { id: "post2", content: "Hidden text", moderated: true },
      {
        id: "post3",
        content: "Post with gated media",
        explicitContent: true,
        external: {
          source: "bluesky",
          id: "uri",
          externalLink: { thumbnailUrl: "https://example.com/photo.jpg" },
        },
      },
    ].map((post) => ({ ...post, createdAt: new Date().toISOString() })),
  }),
}));
const { HomeRightSidebar } = await import("./home-right-sidebar");

test("native home drawer refreshes both trend sources and closes before opening a recent post", () => {
  signedIn = true;
  actions.clear();
  const close = mock();
  const html = renderToStaticMarkup(
    <HomeRightSidebar following onClose={close} />
  );
  expect(html).toMatch(
    /Following controls.*Trending.*#photography.*Night sky.*Top Aura.*ivy.*Who to follow.*Recents.*Visited post.*Privacy/
  );
  expect(html).not.toMatch(/Hidden text|Rendered image|Get your account/);
  expect(actions.has("Search on asocialmedia")).toBe(false);
  expect(actions.has("Close sidebar")).toBe(true);
  actions.get("Refresh trending")?.();
  expect(refetch).toHaveBeenCalledTimes(2);
  expect(close).not.toHaveBeenCalled();
  [...actions].find(([key]) => key.includes("Visited post"))?.[1]();
  expect(close).toHaveBeenCalledTimes(1);
  expect(push).toHaveBeenCalledWith({
    pathname: "/posts/[postId]",
    params: { postId: "post1" },
  });
});

test("native guests can browse trends and sign up without seeing personal cards", () => {
  signedIn = false;
  actions.clear();
  const close = mock();
  const html = renderToStaticMarkup(
    <HomeRightSidebar following={false} onClose={close} />
  );
  expect(html).toMatch(
    /Feed controls.*Trending.*Get your account.*Log in.*Sign up/
  );
  expect(html).not.toMatch(/Recents|Who to follow/);
  actions.get("Sign up")?.();
  expect(close).toHaveBeenCalledTimes(1);
  expect(push).toHaveBeenCalledWith("/(auth)/signup");
});
