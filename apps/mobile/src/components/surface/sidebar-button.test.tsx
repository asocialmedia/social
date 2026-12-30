import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  ICON_BUTTON_SHADOWS_DARK,
  ICON_BUTTON_SHADOWS_LIGHT,
} from "@/theme/shadows";
import { THEMES } from "@/theme/theme";

import { navigationPill } from "./navigation-pill";
import { RightSidebarOpenContext } from "./sidebar-motion";

let pressed = false;
let isDark = false;
const haptic = mock();
const pressable = mock(
  ({
    children,
  }: {
    accessibilityState: { expanded: boolean; selected: boolean };
    children: (state: { pressed: boolean }) => ReactNode;
    onPress: () => void;
  }) => children({ pressed })
);
const gradient = mock(({ children }: { children: ReactNode }) => children);
const surface = mock(({ children }: { children: ReactNode }) => children);
mock.module("react-native", () => ({
  View: surface,
  Pressable: pressable,
  StyleSheet: { create: Object },
}));
mock.module("lucide-react-native", () => ({
  Menu: ({ color }: { color: string }) => `menu ${color}`,
  X: ({ color }: { color: string }) => `close ${color}`,
}));
mock.module("@/lib/interaction/haptics", () => ({ haptic }));
mock.module("@/theme", () => ({
  ICON_BUTTON_SHADOWS_DARK,
  ICON_BUTTON_SHADOWS_LIGHT,
  useAppTheme: () => ({ isDark, theme: isDark ? THEMES.dark : THEMES.light }),
}));
mock.module("./gradient-3d", () => ({ Gradient3D: gradient }));

const { SidebarButton } = await import("./sidebar-button");

test("the sidebar button follows the drawer, including swipe and back dismissals", () => {
  const onPress = mock();
  const draw = (open: boolean) =>
    renderToStaticMarkup(
      <RightSidebarOpenContext.Provider value={open}>
        <SidebarButton accessibilityLabel="Home sidebar" onPress={onPress} />
      </RightSidebarOpenContext.Provider>
    );
  for (const dark of [false, true]) {
    isDark = dark;
    const theme = dark ? THEMES.dark : THEMES.light;
    const active = navigationPill(dark);
    expect(draw(false)).toBe(`menu ${theme.passkeyIcon}`);
    expect(surface.mock.lastCall?.[0]).toMatchObject({
      style: expect.arrayContaining([
        expect.objectContaining({
          borderRadius: 9999,
        }),
        {
          backgroundColor: theme.passkeyBg,
          boxShadow: dark
            ? ICON_BUTTON_SHADOWS_DARK
            : ICON_BUTTON_SHADOWS_LIGHT,
        },
      ]),
    });
    pressed = true;
    expect(draw(false)).toBe(`menu ${theme.passkeyIcon}`);
    pressable.mock.lastCall?.[0].onPress();
    pressed = false;
    expect(draw(true)).toBe(`close ${active.color}`);
    expect(gradient.mock.lastCall?.[0]).toMatchObject({
      colors: active.tint,
      shadows: active.shadows,
      radius: 12,
    });
    expect(pressable.mock.lastCall?.[0].accessibilityState).toEqual({
      expanded: true,
      selected: true,
    });
    expect(draw(false)).toBe(`menu ${theme.passkeyIcon}`);
    expect(pressable.mock.lastCall?.[0].accessibilityState).toEqual({
      expanded: false,
      selected: false,
    });
  }
  expect(onPress).toHaveBeenCalledTimes(2);
  expect(haptic).toHaveBeenCalledWith("drawer");
});
