import PagerView from "@expo/ui/community/pager-view";
import type { PagerViewRef } from "@expo/ui/community/pager-view";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { FeedPager } from "@/features/feed/components/feed-pager";

interface SettingsPagerProps {
  activeIndex: number;
  children: ReactNode[];
  onIndexChange: (index: number) => void;
}

export function SettingsPager(props: SettingsPagerProps) {
  if (Platform.OS === "android") {
    return <AndroidSettingsPager {...props} />;
  }
  return <FeedPager preloadAll publishOnSettle rasterizePages {...props} />;
}

function addPages(current: ReadonlySet<number>, indices: number[]) {
  let next: Set<number> | null = null;
  for (const index of indices) {
    if (!current.has(index)) {
      if (!next) {
        next = new Set(current);
      }
      next.add(index);
    }
  }
  return next ?? current;
}

function neighborPages(index: number, count: number) {
  const pages: number[] = [];
  if (index > 0) {
    pages.push(index - 1);
  }
  if (index < count - 1) {
    pages.push(index + 1);
  }
  return pages;
}

function AndroidSettingsPager({
  activeIndex,
  children,
  onIndexChange,
}: SettingsPagerProps) {
  const pageCount = children.length;
  const clampedIndex =
    pageCount > 0 ? Math.max(0, Math.min(pageCount - 1, activeIndex)) : 0;
  const pager = useRef<PagerViewRef>(null);
  const settledIndex = useRef(clampedIndex);
  const pendingIndex = useRef<number | null>(null);
  const draggingRef = useRef(false);
  const reducedMotion = useReducedMotion();
  // Mount only visited tabs (plus neighbors as the user settles or drags) so
  // entering Settings does not render all six tabs at once, while preserving
  // unsaved form values and scroll refs once a tab has mounted.
  const [visited, setVisited] = useState<ReadonlySet<number>>(
    () => new Set([clampedIndex])
  );
  if (pageCount > 0 && !visited.has(clampedIndex)) {
    setVisited(addPages(visited, [clampedIndex]));
  }

  useEffect(() => {
    if (pageCount === 0) {
      return;
    }
    const timer = setTimeout(() => {
      setVisited((current) =>
        addPages(current, neighborPages(clampedIndex, pageCount))
      );
    }, 150);
    return () => clearTimeout(timer);
  }, [clampedIndex, pageCount]);

  useEffect(() => {
    if (pageCount === 0 || draggingRef.current) {
      return;
    }
    if (
      clampedIndex === settledIndex.current &&
      pendingIndex.current === null
    ) {
      return;
    }
    pendingIndex.current = clampedIndex;
    if (reducedMotion) {
      pager.current?.setPageWithoutAnimation(clampedIndex);
    } else {
      pager.current?.setPage(clampedIndex);
    }
  }, [clampedIndex, pageCount, reducedMotion]);

  if (pageCount === 0) {
    return null;
  }

  return (
    <PagerView
      initialPage={clampedIndex}
      offscreenPageLimit={Math.max(1, pageCount - 1)}
      onPageScrollStateChanged={(event) => {
        const state = event.nativeEvent.pageScrollState;
        if (state === "dragging") {
          draggingRef.current = true;
          // A live swipe can interrupt a tap-driven transition.
          pendingIndex.current = null;
          setVisited((current) =>
            addPages(current, neighborPages(settledIndex.current, pageCount))
          );
        } else if (state === "idle") {
          draggingRef.current = false;
          // Release any stale target if native PagerView skipped onPageSelected.
          pendingIndex.current = null;
        }
      }}
      onPageSelected={(event) => {
        const next = Math.max(
          0,
          Math.min(pageCount - 1, event.nativeEvent.position)
        );
        // A late completion from an interrupted tap must not undo a newer tab.
        if (pendingIndex.current !== null && next !== pendingIndex.current) {
          return;
        }
        pendingIndex.current = null;
        settledIndex.current = next;
        setVisited((current) =>
          addPages(current, [next, ...neighborPages(next, pageCount)])
        );
        onIndexChange(next);
      }}
      ref={pager}
      style={styles.pager}
    >
      {children.map((child, index) => (
        <View
          collapsable={false}
          key={index}
          style={styles.pager}
          pointerEvents={clampedIndex === index ? "auto" : "none"}
          accessibilityElementsHidden={clampedIndex !== index}
          importantForAccessibility={
            clampedIndex === index ? "auto" : "no-hide-descendants"
          }
        >
          {visited.has(index) ? child : null}
        </View>
      ))}
    </PagerView>
  );
}

const styles = StyleSheet.create({ pager: { flex: 1 } });
