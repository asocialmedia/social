import { afterAll, beforeEach, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

const dom = new Window();
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  window: dom,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, value });
}
afterAll(async () => {
  await dom.happyDOM.close();
  for (const [key, descriptor] of originals) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

const dismissKeyboard = mock();
let lastOnChangeText: ((value: string) => void) | undefined;
let lastOnFocus: (() => void) | undefined;

mock.module("lucide-react-native", () => ({
  Search: () => null,
  X: () => null,
}));

mock.module("@/theme", () => ({
  SURFACE_SHADOWS: "none",
  SURFACE_SHADOWS_DARK: "none",
  useAppTheme: () => ({
    isDark: false,
    theme: {
      cardBg: "#ffffff",
      cardBorder: "#dddddd",
      containerBg: "#f5f5f5",
      dividerText: "#666666",
    },
  }),
}));

mock.module("@/components/surface/recipes", () => ({
  premiumInput: () => ({
    background: "#ffffff",
    placeholder: "#888888",
    shadows: "none",
    text: "#111111",
  }),
  themeText: () => ({
    foreground: "#111111",
    muted: "#666666",
  }),
}));

mock.module("react-native", () => ({
  Keyboard: { dismiss: dismissKeyboard },
  Pressable: ({
    accessibilityLabel,
    children,
    onPress,
  }: {
    accessibilityLabel?: string;
    children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
    onPress?: () => void;
  }) => (
    <button
      aria-label={accessibilityLabel}
      onClick={() => onPress?.()}
      type="button"
    >
      {typeof children === "function" ? children({ pressed: false }) : children}
    </button>
  ),
  ScrollView: ({
    children,
    keyboardShouldPersistTaps,
  }: {
    children?: ReactNode;
    keyboardShouldPersistTaps?: string;
  }) => (
    <div data-results-scroll="true" data-taps={keyboardShouldPersistTaps}>
      {children}
    </div>
  ),
  StyleSheet: { create: (styles: unknown) => styles },
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  TextInput: ({
    accessibilityLabel,
    onBlur,
    onChangeText,
    onFocus,
    onSubmitEditing,
    returnKeyType,
    value,
  }: {
    accessibilityLabel?: string;
    onBlur?: () => void;
    onChangeText?: (value: string) => void;
    onFocus?: () => void;
    onSubmitEditing?: () => void;
    returnKeyType?: string;
    value?: string;
  }) => {
    lastOnChangeText = onChangeText;
    lastOnFocus = onFocus;
    return (
      <input
        aria-label={accessibilityLabel}
        data-return-key={returnKeyType}
        onBlur={() => onBlur?.()}
        onChange={(event) => onChangeText?.(event.target.value)}
        onFocus={() => onFocus?.()}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            onSubmitEditing?.();
          }
        }}
        value={value ?? ""}
      />
    );
  },
  View: ({
    accessibilityLiveRegion,
    children,
  }: {
    accessibilityLiveRegion?: string;
    children?: ReactNode;
  }) => <div data-live={accessibilityLiveRegion}>{children}</div>,
}));

const { SettingsSearch } = await import("./settings-search");

beforeEach(() => {
  dismissKeyboard.mockClear();
  lastOnChangeText = undefined;
  lastOnFocus = undefined;
});

test("SettingsSearch renders scrollable results, dismisses on tab change, and clears on select", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const onNavigate = mock();
  const render = (activeTab: "profile" | "account") =>
    act(() =>
      root.render(
        <SettingsSearch activeTab={activeTab} onNavigate={onNavigate} />
      )
    );
  try {
    await render("profile");
    const input = host.querySelector(
      'input[aria-label="Search settings"]'
    ) as HTMLInputElement;
    expect(input.dataset.returnKey).toBe("search");

    await act(() => {
      lastOnFocus?.();
      lastOnChangeText?.("nsfw");
    });
    expect(
      host.querySelector<HTMLElement>('[data-results-scroll="true"]')
    ).not.toBeNull();
    expect(
      host.querySelector<HTMLElement>('[data-results-scroll="true"]')?.dataset
        .taps
    ).toBe("handled");

    // Switching tabs closes the stale dropdown without leaving it covering the next tab.
    await render("account");
    expect(host.querySelector('[data-results-scroll="true"]')).toBeNull();

    // Refocusing reopens matching results, and selecting one navigates and dismisses the keyboard.
    await act(() => {
      lastOnFocus?.();
    });
    const firstResult = host.querySelector(
      '[data-results-scroll="true"] button'
    ) as HTMLButtonElement;
    expect(firstResult).not.toBeNull();
    await act(() => {
      firstResult.click();
    });
    expect(dismissKeyboard).toHaveBeenCalled();
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-results-scroll="true"]')).toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});

test("SettingsSearch shows an accessible empty state when nothing matches", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() =>
      root.render(<SettingsSearch activeTab="profile" onNavigate={mock()} />)
    );

    await act(() => {
      lastOnFocus?.();
      lastOnChangeText?.("zzzxqvnotasetting");
    });
    expect(host.querySelector('[data-live="polite"]')?.textContent).toContain(
      "No settings found"
    );
  } finally {
    await act(() => root.unmount());
  }
});
