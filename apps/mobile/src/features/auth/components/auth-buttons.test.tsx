import { expect, mock, test } from "bun:test";

import type { PropsWithChildren, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

function Surface({ children }: PropsWithChildren) {
  return <div>{children}</div>;
}
mock.module("react-native", () => ({
  View: Surface,
  Text: Surface,
  StyleSheet: { create: Object },
  Pressable: ({
    children,
    disabled,
    accessibilityState,
    accessibilityLabel,
  }: {
    children: (state: { pressed: boolean }) => ReactNode;
    disabled: boolean;
    accessibilityState: { busy: boolean };
    accessibilityLabel: string;
  }) => (
    <button
      disabled={disabled}
      aria-busy={accessibilityState.busy}
      aria-label={accessibilityLabel}
      type="button"
    >
      {children({ pressed: false })}
    </button>
  ),
}));
mock.module("@/components/surface/recipes", () => ({
  ORANGE_GRADIENT: ["orange"],
  ORANGE_DISABLED_GRADIENT: ["muted"],
  ORANGE_PRESSED_GRADIENT: ["pressed"],
}));
mock.module("@/components/surface/gradient-3d", () => ({
  Gradient3D: ({
    children,
    colors,
  }: PropsWithChildren<{ colors: string[] }>) => (
    <div data-fill={colors[0]}>{children}</div>
  ),
}));
mock.module("@/components/feedback/spinner-3d", () => ({
  Spinner3D: ({
    color,
    size,
    variant,
  }: {
    color: string;
    size: number;
    variant: string;
  }) => <span data-spinner={variant} data-color={color} data-size={size} />,
}));
mock.module("@/components/icons/google-icon", () => ({
  GoogleIcon: () => "Google icon",
}));
mock.module("@/components/icons/reddit-icon", () => ({
  RedditIcon: () => "Reddit icon",
}));
mock.module("@/theme", () => ({
  useAppTheme: () => ({ isDark: false, theme: { socialBtnText: "#1f2430" } }),
  LOGIN_BUTTON_DISABLED_SHADOWS: "",
  LOGIN_BUTTON_PRESSED_SHADOWS: "",
  LOGIN_BUTTON_PRESSED_SHADOWS_LIGHT: "",
  LOGIN_BUTTON_SHADOWS: "",
  LOGIN_BUTTON_SHADOWS_LIGHT: "",
  SOCIAL_PRESSED_SHADOWS: "",
  SOCIAL_SHADOWS: "",
}));

const { AuthPrimaryButton } = await import("./auth-primary-button");
const { AuthSocialButtons } = await import("./auth-social-buttons");

test("a busy primary button stays orange and disabled with a white inline indicator", () => {
  const busy = renderToStaticMarkup(
    <AuthPrimaryButton
      label="Log in"
      loading
      disabled={false}
      onPress={mock()}
    />
  );
  expect(busy).toContain('aria-busy="true"');
  expect(busy).toContain("disabled");
  expect(busy).toContain('data-fill="orange"');
  expect(busy).toContain('data-spinner="inline"');
  expect(busy).toContain('data-color="#ffffff"');
  const disabled = renderToStaticMarkup(
    <AuthPrimaryButton label="Create account" disabled onPress={mock()} />
  );
  expect(disabled).toContain('data-fill="muted"');
  expect(disabled).not.toContain("data-spinner");
});

test("an active social sign-in keeps the other icon and locks both buttons", () => {
  const html = renderToStaticMarkup(
    <AuthSocialButtons active="google" disabled={false} onSelect={mock()} />
  );
  expect(html.match(/aria-busy="true"/g)).toHaveLength(1);
  expect(html.match(/disabled=/g)).toHaveLength(2);
  expect(html.match(/data-spinner="inline"/g)).toHaveLength(1);
  expect(html).toContain('data-color="#1f2430"');
  expect(html).toContain('data-size="16"');
  expect(html).not.toContain("Google icon");
  expect(html).toContain("Reddit icon");
});
