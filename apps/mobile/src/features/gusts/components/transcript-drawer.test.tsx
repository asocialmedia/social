import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  btnSurface,
  panel3d,
  premiumInput,
} from "@/components/surface/recipes";

let isDark = true;
let pressed = false;
const content = ({ children }: { children: ReactNode }) => children;
const surface = mock(content);
const gradient = mock(content);
const pressable = mock(
  ({
    children,
  }: {
    children: ReactNode | ((state: { pressed: boolean }) => ReactNode);
    accessibilityLabel: string;
    onPress: () => void;
  }) => (typeof children === "function" ? children({ pressed }) : children)
);

mock.module("react-native", () => ({
  Platform: { OS: "android" },
  Animated: {
    View: surface,
    Value: class {
      readonly value = 0;
      interpolate() {
        return this.value;
      }
    },
  },
  Pressable: pressable,
  ScrollView: content,
  StyleSheet: { create: Object },
  Text: content,
  TextInput: () => "search-field",
  View: surface,
  useWindowDimensions: () => ({ height: 800 }),
}));
mock.module("expo-image", () => ({ Image: () => null }));
mock.module("lucide-react-native", () => ({
  Clipboard: () => null,
  Check: () => null,
  X: () => null,
  Search: () => null,
}));
mock.module("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ bottom: 12, top: 24 }),
}));
mock.module("@/components/feedback/spinner-3d", () => ({
  Spinner3D: () => null,
}));
mock.module("@/components/feedback/toast", () => ({ toast: mock() }));
mock.module("@/components/surface/gradient-3d", () => ({
  Gradient3D: gradient,
}));
mock.module("@/lib/lifecycle/telemetry", () => ({ logWarn: mock() }));
mock.module("@/theme", () => ({ useAppTheme: () => ({ isDark }) }));

const { TranscriptDrawer } = await import("./transcript-drawer");

const onSeek = mock();
function draw(
  timed: boolean,
  rawTranscript: string | null = null,
  duration = 15
) {
  surface.mockClear();
  gradient.mockClear();
  pressable.mockClear();
  return renderToStaticMarkup(
    <TranscriptDrawer
      cues={timed ? [{ start: 3, end: 7, text: "Example" }] : []}
      currentTime={4}
      duration={duration}
      loading={false}
      onClose={mock()}
      onSeek={onSeek}
      rawTranscript={rawTranscript}
    />
  );
}

test("themed transcript sheet and both actions retain their surface treatments", () => {
  for (const dark of [true, false]) {
    isDark = dark;
    for (const down of [false, true]) {
      pressed = down;
      expect(draw(true)).toContain("search-field");
      const panel = panel3d(dark);
      for (const shadow of [panel.shadows, premiumInput(dark, false).shadows]) {
        expect(
          surface.mock.calls.some(
            ([props]) =>
              "style" in props &&
              Array.isArray(props.style) &&
              props.style.some((style) => style.boxShadow === shadow)
          )
        ).toBe(true);
      }
      const tone = down ? btnSurface(dark).pressed : btnSurface(dark).resting;
      for (const [props] of gradient.mock.calls.slice(0, 2)) {
        expect(props).toMatchObject({
          colors: tone.colors,
          shadows: tone.shadows,
        });
      }
      expect(gradient).toHaveBeenCalledTimes(3);
    }
  }
  pressable.mock.calls
    .find(([props]) => props.accessibilityLabel === "Seek to 0:03")?.[0]
    .onPress();
  expect(onSeek).toHaveBeenCalledWith(3);
});

test("only timed transcripts offer search and seeking, and empty ones have no copy action", () => {
  expect(draw(false, "Plain transcript")).not.toContain("search-field");
  expect(
    pressable.mock.calls.map(([props]) => props.accessibilityLabel)
  ).toEqual(["Copy transcript", "Close transcript"]);
  expect(draw(false)).toContain("No transcript available");
  expect(
    pressable.mock.calls.map(([props]) => props.accessibilityLabel)
  ).toEqual(["Close transcript"]);
});

test("timestamps outside the playable clip remain readable without a broken seek target", () => {
  expect(draw(true, null, 3)).toContain("Example");
  expect(
    pressable.mock.calls.map(([props]) => props.accessibilityLabel)
  ).toEqual(["Copy transcript", "Close transcript"]);
  expect(draw(true, null, 0)).toContain("0:03");
});
