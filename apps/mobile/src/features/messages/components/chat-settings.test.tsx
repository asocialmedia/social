import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

function Box({ children }: { children: ReactNode }) {
  return <div>{children}</div>;
}
const controls = mock(
  ({
    children,
  }: {
    children: ReactNode;
    accessibilityLabel: string;
    accessibilityState: {
      selected?: boolean;
      checked?: boolean;
      disabled?: boolean;
      expanded?: boolean;
    };
    accessibilityRole: string;
    onPress: () => void;
  }) => <div>{children}</div>
);
mock.module("react-native", () => ({
  Text: Box,
  View: Box,
  Pressable: controls,
  StyleSheet: { create: (style: object) => style, absoluteFill: {} },
}));
mock.module("lucide-react-native", () => ({
  ChevronDown: () => null,
  ChevronRight: () => null,
}));
mock.module("@/theme", () => ({
  SURFACE_SHADOWS: [],
  SURFACE_SHADOWS_DARK: [],
  useAppTheme: () => ({ theme: {}, isDark: false }),
}));
mock.module("@/features/settings/components/settings-ui", () => ({
  SettingsCard: Box,
  SwitchTrack: () => null,
}));
mock.module("@/components/surface/gradient-3d", () => ({
  Gradient3D: () => <span>raised</span>,
}));
const { ChatTabs, ChatSetting } = await import("./chat-settings");
const { ChevronRight } = await import("lucide-react-native");

test("the raised detail tab follows selection and routes Media by its key", () => {
  const change = mock();
  const html = renderToStaticMarkup(
    <ChatTabs
      value="details"
      options={[
        { key: "details", label: "Details" },
        { key: "shared", label: "Media" },
      ]}
      onChange={change}
    />
  );
  expect(html.match(/raised/g)).toHaveLength(1);
  const [details, media] = controls.mock.calls
    .slice(-2)
    .map(([props]) => props);
  expect(details.accessibilityState.selected).toBe(true);
  expect(media.accessibilityState.selected).toBe(false);
  media.onPress();
  expect(change).toHaveBeenCalledWith("shared");
});

test("the mute switch exposes its actual value and disabled state", () => {
  renderToStaticMarkup(
    <ChatSetting
      label="Mute conversation"
      icon={ChevronRight}
      disabled
      checked={false}
      onPress={mock()}
    />
  );
  const props = controls.mock.calls.at(-1)?.[0];
  expect(props?.accessibilityRole).toBe("switch");
  expect(props?.accessibilityState.checked).toBe(false);
  expect(props?.accessibilityState.disabled).toBe(true);
});
