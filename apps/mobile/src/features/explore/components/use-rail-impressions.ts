import { useCallback, useEffect, useRef } from "react";
import { AppState } from "react-native";
import type { LayoutChangeEvent } from "react-native";
import { useAnimatedReaction, useSharedValue } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import type { FeedPost } from "@/features/feed/lib/feed-types";

import { railInViewport } from "../lib/rail-visibility";

export function useRailImpressions(
  enabled: boolean,
  scrollOffset: SharedValue<number>,
  inset: number,
  record: (items: FeedPost[]) => void
) {
  const viewport = useSharedValue(0);
  const railY = useSharedValue<number | null>(null);
  const tiles = useSharedValue({ y: 0, height: 0 });
  const shown = useRef(false);
  const horizontal = useRef<FeedPost[]>([]);
  const timers = useRef(new Map<FeedPost, ReturnType<typeof setTimeout>>());

  // Count continuous time on both axes. A new horizontal tile must not
  // reset the dwell of another tile that stayed visible.
  const sync = useCallback(() => {
    const pending = timers.current;
    const visible =
      enabled && shown.current && AppState.currentState === "active"
        ? horizontal.current
        : [];
    for (const [item, timer] of pending) {
      if (!visible.includes(item)) {
        clearTimeout(timer);
        pending.delete(item);
      }
    }
    for (const item of visible) {
      if (!pending.has(item)) {
        pending.set(
          item,
          setTimeout(() => record([item]), 300)
        );
      }
    }
  }, [enabled, record]);

  const vertical = useCallback(
    (visible: boolean) => {
      shown.current = visible;
      sync();
    },
    [sync]
  );
  useAnimatedReaction(
    () => {
      if (!enabled) {
        return false;
      }
      const y = railY.get();
      const box = tiles.get();
      return (
        y !== null &&
        railInViewport(
          inset + y + box.y - scrollOffset.get(),
          box.height,
          inset,
          viewport.get()
        )
      );
    },
    (visible, previous) => {
      if (visible !== previous) {
        scheduleOnRN(vertical, visible);
      }
    }
  );
  useEffect(() => {
    const pending = timers.current;
    if (!enabled) {
      return;
    }
    const subscription = AppState.addEventListener("change", sync);
    sync();
    return () => {
      subscription.remove();
      for (const timer of pending.values()) {
        clearTimeout(timer);
      }
      pending.clear();
    };
  }, [enabled, sync]);

  const handleViewableItemsChanged = useCallback(
    ({
      viewableItems,
    }: {
      viewableItems: { item: FeedPost; isViewable: boolean }[];
    }) => {
      horizontal.current = viewableItems.flatMap(({ item, isViewable }) =>
        isViewable ? [item] : []
      );
      sync();
    },
    [sync]
  );

  return {
    handleViewableItemsChanged,
    handleViewport: (event: LayoutChangeEvent) =>
      viewport.set(event.nativeEvent.layout.height),
    handleRail: (event: LayoutChangeEvent) =>
      railY.set(event.nativeEvent.layout.y),
    handleTiles: (event: LayoutChangeEvent) => {
      const { y, height } = event.nativeEvent.layout;
      tiles.set({ y, height });
    },
  };
}
