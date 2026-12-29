import { expect, mock, test } from "bun:test";

import { createElement } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

function PlaceholderView({
  children,
  accessibilityLabel,
  accessibilityState,
  testID,
}: {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityState?: { busy?: boolean };
  testID?: string;
}) {
  return createElement(
    "div",
    {
      "aria-busy": accessibilityState?.busy,
      "aria-label": accessibilityLabel,
      "data-testid": testID,
    },
    children
  );
}

mock.module("react-native", () => ({ View: PlaceholderView }));
mock.module("react-native-reanimated", () => ({
  default: { View: PlaceholderView },
  useAnimatedStyle: (read: () => { opacity: number }) => read(),
}));
mock.module("@/components/feedback/use-skeleton-pulse", () => ({
  useSkeletonPulse: () => ({ get: () => 0.6 }),
}));
mock.module("@/theme", () => ({
  useAppTheme: () => ({ theme: { dividerLine: "rgba(0,0,0,0.08)" } }),
}));

const { EddieThreadSkeleton } = await import("./eddie-thread-skeleton");

test("opening a discussion reserves three rows with a single busy announcement", () => {
  const html = renderToStaticMarkup(<EddieThreadSkeleton />);
  expect(html).toContain('aria-label="Loading eddies"');
  expect(html.match(/aria-busy="true"/g)).toHaveLength(1);
  expect(html.match(/data-testid="eddie-skeleton-row"/g)).toHaveLength(3);
});

test("loading another page only adds a single compact row", () => {
  const html = renderToStaticMarkup(<EddieThreadSkeleton more />);
  expect(html).toContain('aria-label="Loading more eddies"');
  expect(html.match(/data-testid="eddie-skeleton-row"/g)).toHaveLength(1);
});
