import {
  discoveryFeedOptions,
  discoveryFeedPress,
  discoveryMenuMotion,
} from "@asm/ui/lib/home-feed-controls";
import type { DiscoveryFleetFeed } from "@asm/ui/lib/home-feed-controls";
import { ChevronDown, Flame, Sparkles } from "lucide-react-native";
import type { LucideProps } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { ViewInstance } from "react-native";
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { panel3d } from "@/components/surface/recipes";
import { discoveryMenuLayout } from "@/features/home/lib/discovery-menu-layout";
import { BRAND_COLORS, useAppTheme } from "@/theme";

import type { FeedTabDef } from "./feed-tabs";
import { FeedTabs } from "./feed-tabs";
import type { MenuAnchor } from "./more-menu";
import { PostMenuRow } from "./post-menu-row";

function FilledSparkles(props: LucideProps) {
  return <Sparkles {...props} fill={props.color ?? "currentColor"} />;
}

function FilledFlame(props: LucideProps) {
  return <Flame {...props} fill={props.color ?? "currentColor"} />;
}

function DiscoveryMenu({
  anchor,
  discovery,
  onChange,
  onClose,
}: {
  anchor: MenuAnchor;
  discovery: DiscoveryFleetFeed;
  onChange: (feed: DiscoveryFleetFeed) => void;
  onClose: () => void;
}) {
  const { theme, isDark } = useAppTheme();
  const window = useWindowDimensions();
  const panel = panel3d(isDark);
  const { current, alternative } = discoveryFeedOptions(discovery);
  const CurrentIcon =
    discovery === "personalized" ? FilledSparkles : FilledFlame;
  const AlternativeIcon =
    discovery === "personalized" ? FilledFlame : FilledSparkles;
  const layout = discoveryMenuLayout(anchor, window.width);
  const reduced = useReducedMotion();
  const progress = useSharedValue(reduced ? 1 : 0);
  const closing = useRef(false);
  useEffect(() => {
    if (!reduced) {
      const { durationMs, ease } = discoveryMenuMotion.open;
      progress.set(
        withTiming(1, { duration: durationMs, easing: Easing.bezier(...ease) })
      );
    }
  }, [progress, reduced]);
  const extraHeight = layout.rowHeight + 6 + StyleSheet.hairlineWidth;
  const surface = useAnimatedStyle(() => ({
    height: layout.rowHeight + extraHeight * progress.get(),
    opacity: progress.get(),
  }));
  const chevron = useAnimatedStyle(() => ({
    transform: [{ rotate: `${180 * progress.get()}deg` }],
  }));

  const dismiss = (next?: DiscoveryFleetFeed) => {
    if (closing.current) {
      return;
    }
    closing.current = true;
    const finish = () => {
      onClose();
      if (next) {
        onChange(next);
      }
    };
    if (reduced) {
      finish();
      return;
    }
    const { durationMs, ease } = discoveryMenuMotion.close;
    progress.set(
      withTiming(
        0,
        { duration: durationMs, easing: Easing.bezier(...ease) },
        (finished) => {
          if (finished) {
            scheduleOnRN(finish);
          }
        }
      )
    );
  };
  return (
    <Modal
      animationType="none"
      navigationBarTranslucent
      onRequestClose={() => dismiss()}
      statusBarTranslucent
      transparent
      visible
    >
      <Pressable
        accessibilityLabel="Close menu"
        onPress={() => dismiss()}
        style={StyleSheet.absoluteFill}
      />
      <Animated.View
        accessibilityRole="menu"
        style={[
          styles.menu,
          surface,
          {
            backgroundColor: panel.background,
            borderColor: panel.border,
            boxShadow: panel.shadows,
            left: layout.left,
            top: layout.top,
            width: layout.width,
          },
        ]}
      >
        <Pressable
          accessibilityLabel={`${current.label}, close feed menu`}
          accessibilityRole="button"
          onPress={() => dismiss()}
          style={[styles.current, { height: layout.headerHeight }]}
        >
          <CurrentIcon color={BRAND_COLORS.primary} size={16} />
          <View style={styles.label}>
            <Text
              style={{
                color: theme.inputText,
                fontFamily: "SofiaProBold",
                fontSize: 14,
              }}
            >
              {current.label}
            </Text>
            <Animated.View style={chevron}>
              <ChevronDown color={theme.inputText} size={14} />
            </Animated.View>
          </View>
        </Pressable>
        <View
          style={[styles.separator, { backgroundColor: theme.dividerLine }]}
        />
        <View style={[styles.alternative, { height: layout.rowHeight }]}>
          <PostMenuRow
            icon={AlternativeIcon}
            label={alternative.label}
            onPress={() => dismiss(alternative.value)}
          />
        </View>
      </Animated.View>
    </Modal>
  );
}

// Home and Explore have different route names for the same first tab.
export function DiscoveryTabs<T extends string>({
  active,
  activeAccessory,
  alignment,
  bordered,
  labelTestID,
  onChange,
  onDiscoveryChange,
  scrollable,
  tabs,
}: {
  active: T;
  activeAccessory?: ReactNode;
  alignment?: "start" | "center";
  bordered?: boolean;
  labelTestID: string;
  onChange: (tab: T) => void;
  onDiscoveryChange: (feed: DiscoveryFleetFeed) => void;
  scrollable?: boolean;
  tabs: readonly [FeedTabDef<T>, ...FeedTabDef<T>[]];
}) {
  const { theme } = useAppTheme();
  const discovery = tabs[0].value;
  const menuFeed = discovery === "trending" ? "trending" : "personalized";
  const trigger = useRef<ViewInstance>(null);
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  const [discoveryLabelX, setDiscoveryLabelX] = useState(0);
  const [discoveryTextLayouts, setDiscoveryTextLayouts] = useState<
    Partial<Record<DiscoveryFleetFeed, { x: number; width: number }>>
  >({});
  const discoveryText = discoveryTextLayouts[menuFeed];
  return (
    <>
      <FeedTabs<T>
        active={active}
        bordered={bordered}
        alignment={alignment}
        scrollable={scrollable}
        tabs={tabs}
        onPressActive
        indicatorLabelLayout={(tab) => {
          if (tab.value !== discovery) {
            return;
          }
          if (!discoveryText) {
            return null;
          }
          return {
            width: discoveryText.width,
            x: discoveryLabelX + discoveryText.x,
          };
        }}
        indicatorWidth={(tab, width) => {
          if (tab.value === discovery) {
            return width * 0.6;
          }
          return tab.value === "following" ? Math.max(48, width * 0.6) : 24;
        }}
        onChange={(value) => {
          if (value === discovery) {
            const action = discoveryFeedPress(active, discovery);
            if (action.type === "navigate") {
              onChange(action.feed);
              return;
            }
            trigger.current?.measureInWindow((x, y, width, height) =>
              setAnchor({ height, width, x, y })
            );
          } else {
            onChange(value);
          }
        }}
        renderLabel={(tab, selected) => (
          <View
            ref={tab.value === discovery ? trigger : undefined}
            onLayout={(event) => {
              if (tab.value === discovery) {
                setDiscoveryLabelX(event.nativeEvent.layout.x);
              }
            }}
            style={styles.label}
          >
            <Text
              testID={tab.value === discovery ? labelTestID : undefined}
              onLayout={(event) => {
                if (tab.value !== discovery) {
                  return;
                }
                const { width, x } = event.nativeEvent.layout;
                setDiscoveryTextLayouts((current) =>
                  current[menuFeed]?.width === width &&
                  current[menuFeed]?.x === x
                    ? current
                    : { ...current, [menuFeed]: { width, x } }
                );
              }}
              style={{
                color: selected ? theme.inputText : theme.dividerText,
                fontFamily: selected ? "SofiaProBold" : "SofiaProMed",
                fontSize: 14,
              }}
            >
              {tab.label}
            </Text>
            {tab.value === discovery ? (
              <ChevronDown
                color={selected ? theme.inputText : theme.dividerText}
                size={14}
              />
            ) : null}
            {selected ? activeAccessory : null}
          </View>
        )}
      />
      {anchor && active === discovery ? (
        <DiscoveryMenu
          anchor={anchor}
          discovery={menuFeed}
          onClose={() => setAnchor(null)}
          onChange={onDiscoveryChange}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  alternative: { margin: 3 },
  current: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 11,
  },
  menu: {
    borderRadius: 16,
    borderWidth: 1,
    position: "absolute",
    overflow: "hidden",
  },
  separator: { height: StyleSheet.hairlineWidth, marginHorizontal: 10 },
  label: { alignItems: "center", flexDirection: "row", gap: 5 },
});
