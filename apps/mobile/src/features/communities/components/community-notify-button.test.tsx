import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { navigationPill } from "@/components/surface/navigation-pill";

let isDark = false;
mock.module("@/theme", () => ({ useAppTheme: () => ({ isDark }) }));
mock.module("react-native", () => ({
  Pressable: ({
    children,
  }: {
    children: (state: { pressed: boolean }) => ReactNode;
  }) => children({ pressed: false }),
  StyleSheet: { create: Object },
  View: ({ children }: { children: ReactNode }) => children,
}));
mock.module("lucide-react-native", () => ({
  Bell: ({ fill }: { fill: string }) => `filled bell ${fill}`,
  BellOff: () => "muted bell",
}));
mock.module("@/components/surface/gradient-3d", () => ({
  Gradient3D: ({
    children,
    colors,
    shadows,
  }: {
    children: ReactNode;
    colors: readonly string[];
    shadows: string;
  }) => (
    <span data-colors={colors.join(",")} data-shadows={shadows}>
      {children}
    </span>
  ),
}));

const { CommunityNotifyButton } = await import("./community-notify-button");

function renderBell(subscribed: boolean) {
  return renderToStaticMarkup(
    <CommunityNotifyButton
      isLoggedIn
      membershipState={{
        canModerate: false,
        isOwner: false,
        membership: null,
        pending: false,
        requireLogin: mock(),
        setSubscribed: mock(),
        subscribed,
        toggle: mock(),
      }}
      onRequireLogin={mock()}
    />
  );
}

test("only the subscribed bell uses the bottom bar tint in both themes", () => {
  for (const dark of [false, true]) {
    isDark = dark;
    const active = navigationPill(dark);
    const subscribed = renderBell(true);
    expect(subscribed).toContain(active.tint.join(","));
    expect(subscribed).toContain(active.shadows);
    expect(subscribed).toContain(`filled bell ${active.color}`);
    expect(renderBell(false)).toBe("muted bell");
  }
});
