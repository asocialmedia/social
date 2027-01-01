import { requireNativeView, requireOptionalNativeModule } from "expo";
import { BlurTargetView } from "expo-blur";
import type { BlurViewProps } from "expo-blur";
import type { ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import type { ViewProps } from "react-native";
import Reanimated, {
  createAnimatedComponent,
  useAnimatedProps,
  useAnimatedStyle,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";

interface ViewportProps {
  adjacent: ReactNode;
  background: string;
  children: ReactNode;
  destination: ReactNode;
  headerHeight: number;
  handoffHeight?: number;
  jump: SharedValue<number>;
  jumping: SharedValue<boolean>;
  strip: SharedValue<number>;
}

const renderer = requireOptionalNativeModule<{
  clippedStrip?: boolean;
  partialPull?: boolean;
  stripHandoff?: boolean;
  pillBlur?: boolean;
}>("FeedRenderer");
const PreviewStrip = renderer?.clippedStrip
  ? requireNativeView<ViewProps>("FeedRenderer", "FeedStripView")
  : View;
export const FeedGlass =
  renderer?.pillBlur === true
    ? requireNativeView<ViewProps>("FeedRenderer", "FeedGlassView")
    : null;
export const stripHandoff =
  Platform.OS === "android" && renderer?.stripHandoff === true;
export const partialPull = renderer?.partialPull === true;
const NativeViewport = renderer
  ? createAnimatedComponent(
      requireNativeView<
        ViewProps & {
          feedTravel?: number;
          headerInset?: number;
          handoffHeight?: number;
          moveTimeline?: boolean;
        }
      >("FeedRenderer")
    )
  : null;

export const nativeRenderer = Boolean(NativeViewport);

const previewProps = {
  collapsable: false,
  pointerEvents: "none",
  importantForAccessibility: "no-hide-descendants",
  accessibilityElementsHidden: true,
} as const;

const styles = StyleSheet.create({
  fill: { flex: 1, overflow: "hidden" },
  card: { position: "absolute", bottom: "100%", left: 0, right: 0 },
});

// One signed distance selects an adjacent pull or a direct jump. Sending
// both offsets separately would expose mismatched layers for one frame.
function NativeFeedViewport({
  adjacent,
  background,
  children,
  destination,
  headerHeight,
  handoffHeight = 0,
  jump,
  jumping,
  strip,
}: ViewportProps) {
  const animatedProps = useAnimatedProps(() => ({
    feedTravel: jump.get() > 0 ? -jump.get() : strip.get(),
    ...(Platform.OS === "ios" ? { moveTimeline: jumping.get() } : {}),
  }));
  if (!NativeViewport) {
    return null;
  }
  const card = [styles.card, { backgroundColor: background }];
  return (
    <NativeViewport
      headerInset={headerHeight}
      {...(stripHandoff ? { handoffHeight } : {})}
      animatedProps={animatedProps}
      style={styles.fill}
    >
      <View collapsable={false} style={styles.fill}>
        {children}
      </View>
      {adjacent ? (
        <PreviewStrip {...previewProps} style={card}>
          {adjacent}
        </PreviewStrip>
      ) : null}
      {destination ? (
        <View {...previewProps} style={card}>
          {destination}
        </View>
      ) : null}
    </NativeViewport>
  );
}

// Expo Go and binaries predating the native module keep the same queue.
function PortableFeedViewport({
  adjacent,
  background,
  children,
  destination,
  headerHeight,
  jump,
  jumping,
  strip,
}: ViewportProps) {
  const jumpStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: jump.get() }],
  }));
  const incomingStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: strip.get() }],
  }));
  const listStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY:
          Platform.OS === "ios" && !jumping.get()
            ? 0
            : strip.get() + jump.get(),
      },
    ],
  }));
  const card = [styles.card, { backgroundColor: background }];
  return (
    <View style={styles.fill}>
      <Reanimated.View style={[styles.fill, listStyle]}>
        {children}
      </Reanimated.View>
      {adjacent ? (
        <View
          {...previewProps}
          style={[
            StyleSheet.absoluteFill,
            { top: headerHeight, overflow: "hidden" },
          ]}
        >
          <Reanimated.View style={[card, incomingStyle]}>
            {adjacent}
          </Reanimated.View>
          {destination ? (
            <Reanimated.View style={[card, jumpStyle]}>
              {destination}
            </Reanimated.View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const Viewport = nativeRenderer ? NativeFeedViewport : PortableFeedViewport;

export function FeedViewport({
  blurTarget,
  ...props
}: ViewportProps & { blurTarget: BlurViewProps["blurTarget"] }) {
  const feed = <Viewport {...props} />;
  // A stable target keeps the recycler mounted across count and focus changes.
  return !FeedGlass && Platform.OS === "android" && Platform.Version >= 31 ? (
    <BlurTargetView ref={blurTarget} style={styles.fill}>
      {feed}
    </BlurTargetView>
  ) : (
    feed
  );
}
