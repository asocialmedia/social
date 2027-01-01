import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

function Container({ children }: { children: ReactNode }) {
  return <div>{children}</div>;
}

mock.module("expo", () => ({
  requireOptionalNativeModule: () => ({
    clippedStrip: true,
    stripHandoff: true,
    pillBlur: true,
    partialPull: true,
  }),
  requireNativeView:
    (_module: string, name?: string) =>
    ({
      children,
      animatedProps,
      handoffHeight,
      pointerEvents,
      importantForAccessibility,
    }: {
      children: ReactNode;
      handoffHeight?: number;
      animatedProps?: { feedTravel: number };
      pointerEvents?: string;
      importantForAccessibility?: string;
    }) => (
      <div
        data-layer={name ?? "viewport"}
        data-hold={handoffHeight}
        data-shift={animatedProps?.feedTravel}
        data-events={pointerEvents}
        data-access={importantForAccessibility}
      >
        {children}
      </div>
    ),
}));
mock.module("react-native", () => ({
  Platform: { OS: "android", Version: 36 },
  View: Container,
  StyleSheet: { create: Object },
}));
mock.module("expo-blur", () => ({ BlurTargetView: Container }));
mock.module("react-native-reanimated", () => ({
  default: { View: Container },
  createAnimatedComponent: (view: unknown) => view,
  makeMutable: (value: unknown) => ({ get: () => value }),
  useAnimatedProps: (read: () => unknown) => read(),
  useAnimatedStyle: (read: () => unknown) => read(),
}));
const { makeMutable } = await import("react-native-reanimated");
const { FeedViewport } = await import("./feed-viewport");

const render = (jump: number, handoffHeight = 0) =>
  renderToStaticMarkup(
    <FeedViewport
      adjacent={<>older queued row,nearest queued row</>}
      background="#fff"
      blurTarget={undefined}
      destination="pill target"
      headerHeight={114}
      handoffHeight={handoffHeight}
      jumping={makeMutable(jump > 0)}
      jump={makeMutable(jump)}
      strip={makeMutable(71)}
    >
      reading position
    </FeedViewport>
  );

test("only adjacent rows use the clipped strip, keeping the recycler and jump target separate", () => {
  const pull = render(0);
  expect(pull).toContain('data-shift="71"');
  expect(pull).toContain(
    '<div>reading position</div><div data-layer="FeedStripView" data-events="none" data-access="no-hide-descendants">older queued row,nearest queued row</div><div>pill target</div>'
  );
  expect(render(324)).toContain('data-shift="-324"');
});

test("the real list receives a distinct preview cover during Android placement", () => {
  expect(render(0, 41)).toContain('data-hold="41"');
  expect(render(0)).toContain('data-hold="0"');
});
