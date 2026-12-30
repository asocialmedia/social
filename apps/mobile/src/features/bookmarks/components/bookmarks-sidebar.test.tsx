import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const actions = new Map<string, () => void>();
const push = mock();
function Surface({
  accessibilityLabel,
  children,
  onPress,
}: {
  accessibilityLabel?: string;
  children?: ReactNode;
  onPress?: () => void;
}) {
  if (onPress) {
    actions.set(accessibilityLabel ?? renderToStaticMarkup(children), onPress);
  }
  return <span>{children}</span>;
}
mock.module("react-native", () => ({
  Pressable: Surface,
  Text: Surface,
  View: Surface,
}));
mock.module("expo-router", () => ({ useRouter: () => ({ push }) }));
mock.module("lucide-react-native", () => ({
  Bookmark: Surface,
  Clapperboard: Surface,
  Globe: Surface,
  History: Surface,
  Eye: Surface,
  Flame: Surface,
  MessageCircle: Surface,
  ShieldAlert: Surface,
  Newspaper: Surface,
  ChevronRight: Surface,
}));
mock.module("@/theme", () => ({ useAppTheme: () => ({ theme: {} }) }));
mock.module("@/features/home/components/right-sidebar-content", () => ({
  RightSidebarContent: ({
    header,
    children,
  }: {
    header: ReactNode;
    children: ReactNode;
  }) => (
    <div>
      {header}
      {children}
    </div>
  ),
}));
mock.module("@/features/settings/components/settings-ui", () => ({
  SettingsCard: Surface,
  SettingsDialogIcon: Surface,
  SettingsWell: Surface,
}));
mock.module("@/components/surface/gradient-3d", () => ({
  Gradient3D: Surface,
}));
mock.module("@/components/surface/recipes", () => ({
  pressedPill: () => ({}),
}));
mock.module("expo-image", () => ({ Image: Surface }));
mock.module("@/components/feedback/spinner-3d", () => ({ Spinner3D: Surface }));
mock.module("@/components/feedback/sidebar-skeleton", () => ({
  SidebarSkeleton: Surface,
}));
mock.module("@/features/feed/components/mastodon-icon", () => ({
  ExternalSourceIcon: Surface,
}));
mock.module("@/features/home/components/user-badge", () => ({
  UserBadge: Surface,
}));
mock.module("@/lib/interaction/open-url", () => ({ openExternalUrl: mock() }));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://example.com",
}));
mock.module("@/features/feed/state/use-post-history", () => ({
  usePostHistory: () => ({
    network: { ready: true },
    query: {},
    posts: [
      {
        id: "recent1",
        content: "A recent post",
        createdAt: new Date().toISOString(),
      },
    ],
  }),
}));
const { BookmarksSidebar } = await import("./bookmarks-sidebar");

test("native drawer totals saved categories and closes on category or history navigation", () => {
  const close = mock();
  const select = mock();
  const html = renderToStaticMarkup(
    <BookmarksSidebar
      activeTab="posts"
      counts={{ postCount: 9, gustCount: 0, hnCount: 3, lemmyCount: 4 }}
      onSelect={select}
      onClose={close}
    />
  );
  expect(html).toMatch(
    /Your Bookmarks.*16 saved.*Fleets.*Gusts.*Lemmy.*World.*Recents.*A recent post.*Privacy/
  );
  for (const label of [
    "Fleets",
    "Gusts",
    "Lemmy",
    "World",
    "Open post history",
    "A recent post",
  ]) {
    const action = [...actions].find(([key]) => key.includes(label));
    expect(action).toBeDefined();
    action?.[1]();
  }
  expect(select.mock.calls).toEqual([
    ["posts"],
    ["gusts"],
    ["lemmy"],
    ["world"],
  ]);
  expect(push).toHaveBeenCalledWith("/history");
  expect(push).toHaveBeenCalledWith({
    pathname: "/posts/[postId]",
    params: { postId: "recent1" },
  });
  expect(close).toHaveBeenCalledTimes(6);
});
