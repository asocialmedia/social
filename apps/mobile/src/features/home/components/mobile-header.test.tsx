import { expect, mock, test } from "bun:test";

import { createContext } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const open = mock();
const profile = createContext(open);
const slide = {
  progress: 0,
  interpolate({ outputRange }: { outputRange: number[] }) {
    return this.progress ? outputRange.at(-1) : outputRange[0];
  },
};
const surface = ({ children }: { children: ReactNode }) => children;
const motion = mock();
const button = mock(
  ({
    accessibilityLabel,
  }: {
    accessibilityLabel?: string;
    onPress: () => void;
  }) => accessibilityLabel ?? null
);
mock.module("react-native", () => ({
  Animated: {
    Value: class {
      interpolate = slide.interpolate.bind(slide);
    },
    View: ({ children, style }: { children: ReactNode; style: unknown }) => {
      if (Array.isArray(style)) {
        motion(style[1].transform);
      }
      return children;
    },
  },
  PixelRatio: { roundToNearestPixel: (size: number) => size },
  Pressable: button,
  StyleSheet: { create: Object },
  View: surface,
}));
let pathname = "/";
const dismissTo = mock();
const requestFeedTop = mock();
mock.module("@/features/feed/state/feed-store", () => ({ requestFeedTop }));
mock.module("expo-router", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ dismissTo }),
}));
mock.module("expo-image", () => ({ Image: () => null }));
mock.module("expo-linear-gradient", () => ({ LinearGradient: surface }));
mock.module("lucide-react-native", () => ({}));
mock.module("react-native-safe-area-context", () => ({
  SafeAreaView: surface,
  useSafeAreaInsets: () => ({ top: 32 }),
}));
mock.module("@/theme", () => ({ useAppTheme: () => ({ theme: {} }) }));
mock.module("@/assets/images/asm.png", () => ({ default: 1 }));
mock.module("@/assets/images/avatar-placeholder.png", () => ({ default: 2 }));
mock.module("@/features/search/state/search-store", () => ({
  useSearchStore: {},
}));
mock.module("@/lib/lifecycle/telemetry", () => ({ logWarn: mock() }));
mock.module("@/lib/network/api-env", () => ({ getApiBaseUrl: () => "" }));
mock.module("./profile-sidebar-layout", () => ({
  ProfileSidebarContext: profile,
}));
mock.module("./mobile-bottom-nav", () => ({}));
mock.module("./use-popup-profile", () => ({
  usePopupProfile: () => ({ state: { status: "loading" } }),
}));
mock.module("./user-profile-popup", () => ({ UserProfilePopup: () => null }));

const { MobileHeader } = await import("./mobile-header");
const account = { id: "alice", username: "Alice" };
const draw = (user: typeof account | null) =>
  renderToStaticMarkup(
    <MobileHeader hideOnScroll={false} user={user}>
      <nav />
    </MobileHeader>
  );

test("one profile target travels with the Home header and still opens the drawer", () => {
  for (const hidden of [false, true, false]) {
    slide.progress = Number(hidden);
    button.mockClear();
    const html = draw(account);
    expect(html).toContain("<nav></nav>");
    const targets = button.mock.calls.filter(
      ([props]) => props.accessibilityLabel === "Open profile menu for Alice"
    );
    expect(targets).toHaveLength(1);
    targets[0]?.[0].onPress();
    expect(motion.mock.lastCall?.[0]).toEqual([
      { translateY: hidden ? 53 : 0 },
      { translateX: hidden ? -2 : 0 },
      { scale: hidden ? 0.9 : 1 },
    ]);
  }
  expect(open).toHaveBeenCalledTimes(3);
  motion.mockClear();
  expect(draw(null)).toContain("<nav></nav>");
  const other = renderToStaticMarkup(<MobileHeader user={account} />);
  expect(other).toContain("Open profile menu for Alice");
  expect(motion).not.toHaveBeenCalled();
});

test("the logo returns to Home from another route and reselects an active Home feed", () => {
  for (const route of ["/communities", "/"]) {
    pathname = route;
    button.mockClear();
    draw(account);
    const logo = button.mock.calls.find(([props]) =>
      props.accessibilityLabel?.startsWith("asocialmedia,")
    );
    expect(logo).toBeDefined();
    logo?.[0].onPress();
  }
  expect(dismissTo).toHaveBeenCalledTimes(1);
  expect(dismissTo).toHaveBeenCalledWith("/");
  expect(requestFeedTop).toHaveBeenCalledWith("home");
});
