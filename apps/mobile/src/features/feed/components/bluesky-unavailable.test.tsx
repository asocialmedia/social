import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

function Container({ children }: { children: ReactNode }) {
  return <div>{children}</div>;
}

mock.module("react-native", () => ({
  Pressable: () => <button type="button">Action</button>,
  StyleSheet: { create: (styles: unknown) => styles },
  Text: Container,
  View: ({
    children,
    style,
  }: {
    children?: ReactNode;
    style?: { borderWidth?: number };
  }) => <div data-border={style?.borderWidth}>{children}</div>,
}));
mock.module("lucide-react-native", () => ({ RotateCw: () => null }));
mock.module("@/components/surface/gradient-3d", () => ({
  Gradient3D: Container,
}));
mock.module("@/components/surface/recipes", () => ({
  blueskySurfaceShadows: () => "",
}));
mock.module("@/theme", () => ({ useAppTheme: () => ({ isDark: true }) }));
mock.module("./mastodon-icon", () => ({
  ExternalSourceIcon: ({ source }: { source: string }) => (
    <svg aria-label={source} />
  ),
}));

const { BlueskyUnavailable } = await import("./bluesky-unavailable");
for (const source of ["bluesky", "mastodon"] as const) {
  test(`an unavailable ${source} quote identifies its network without offering a dead action`, () => {
    const html = renderToStaticMarkup(<BlueskyUnavailable source={source} />);
    expect(html).toContain(`aria-label="${source}"`);
    expect(html).toContain(
      source === "bluesky"
        ? "Bluesky post unavailable"
        : "Mastodon post unavailable"
    );
    expect(html).toContain("removed or made private");
    expect(html).not.toContain("data-border");
    expect(html).not.toContain("<button");
  });
}
