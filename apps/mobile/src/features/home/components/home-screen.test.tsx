import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

let memoryReady = true;
let signedIn = false;
function Container({ children }: { children: ReactNode }) {
  return <div>{children}</div>;
}

mock.module("react-native", () => ({
  Animated: {
    Value: class {
      value = 0;
      interpolate() {
        return this.value;
      }
    },
    View: ({ children }: { children: ReactNode }) => (
      <section>{children}</section>
    ),
  },
  Platform: { OS: "android" },
  StyleSheet: { create: (value: unknown) => value },
  View: Container,
}));
mock.module("react-native-reanimated", () => ({
  default: { View: Container },
  useAnimatedStyle: () => ({}),
  useSharedValue: (value: number) => ({ get: () => value }),
}));
mock.module("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 32, bottom: 8 }),
}));
mock.module("expo-router", () => ({
  useLocalSearchParams: () => ({}),
  useRouter: () => ({}),
}));
mock.module("@/components/surface/sidebar-reveal", () => ({
  SidebarReveal: Container,
  useSidebarBack: () => null,
}));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({
    isPending: !signedIn,
    user: signedIn ? { id: "viewer" } : null,
  }),
}));
mock.module("@/features/composer/components/post-editor", () => ({
  PostEditor: () => <article>composer</article>,
}));
mock.module("@/features/composer/state/composer-store", () => ({
  useComposerStore: () => false,
}));
mock.module("@/features/feed/components/feed-list", () => ({
  FeedList: ({
    active,
    headerHeight,
  }: {
    active: boolean;
    headerHeight: number;
  }) => (active ? <main data-spacer={headerHeight} /> : null),
}));
mock.module("@/features/feed/components/feed-pager", () => ({
  FeedPager: ({
    children,
    overlay,
  }: {
    children: ReactNode;
    overlay: ReactNode;
  }) => (
    <div>
      <div data-track="feed">{children}</div>
      {overlay}
    </div>
  ),
}));
mock.module("@/features/feed/components/feed-skeleton", () => ({
  FeedSkeleton: () => <div>post skeletons</div>,
}));
mock.module("@/features/feed/state/tab-store-native", () => ({
  useHomeTabMemoryReady: () => memoryReady,
  useTabStore: () => null,
}));
mock.module("@/features/notifications/state/use-unread-count", () => ({
  useUnreadNotificationCount: () => 0,
}));
mock.module("@/features/search/state/search-store", () => ({
  useSearchStore: {},
}));
mock.module("@/lib/interaction/haptics", () => ({ haptic: () => null }));
mock.module("@/lib/lifecycle/startup-context", () => ({
  useStartupPresented: () => true,
}));
mock.module("@/lib/lifecycle/use-screen-foreground", () => ({
  useScreenForeground: () => true,
}));
mock.module("@/theme", () => ({ useAppTheme: () => ({ theme: {} }) }));
mock.module("./use-warm-feeds", () => ({ useWarmFeeds: () => {} }));
mock.module("./guest-auth-bar", () => ({ GuestAuthBar: () => null }));
mock.module("./home-feed-controls", () => ({
  HomeFeedControls: () => <nav />,
}));
mock.module("./home-right-sidebar", () => ({
  HomeRightSidebar: () => null,
  HomeSidebarPlaceholder: () => null,
}));
mock.module("./mobile-bottom-nav", () => ({ MobileBottomNav: () => null }));
mock.module("./mobile-header", () => ({
  headerSlide: { interpolate: () => 0 },
  MobileHeader: ({
    children,
    hideOnScroll,
  }: {
    children: ReactNode;
    hideOnScroll: boolean;
  }) => <header data-slide={String(hideOnScroll)}>{children}</header>,
}));

const { default: HomeScreen } = await import("./home-screen");

test("the collapsing Android header never moves the pager under a held finger", () => {
  memoryReady = true;
  const html = renderToStaticMarkup(<HomeScreen />);
  expect(html).toContain(
    '<section><header data-slide="false"><nav></nav></header></section>'
  );
  expect(html).toContain('<main data-spacer="56">');
  expect(html.indexOf("<main")).toBeGreaterThan(html.indexOf("</section>"));
});

test("waiting for the saved home tab uses post skeletons", () => {
  memoryReady = false;
  const html = renderToStaticMarkup(<HomeScreen />);
  expect(html).toContain("post skeletons");
  expect(html).not.toContain("<main");
});

test("the editor follows the animated controls without moving the timeline", () => {
  signedIn = true;
  memoryReady = true;
  try {
    const html = renderToStaticMarkup(<HomeScreen />);
    expect(html).toContain(
      "<section><div><article>composer</article></div></section>"
    );
    const track = html.indexOf('data-track="feed"');
    expect(track).toBeGreaterThan(html.indexOf("</section>"));
    expect(track).toBeLessThan(html.indexOf("<article>"));
  } finally {
    signedIn = false;
  }
});
