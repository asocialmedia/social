// Section scroll registry for settings search.
//
// Web's settings search navigates to a tab and then scrolls `#sectionId` into
// view. Native has no DOM, so each section reports its offset within the
// active tab's scroll content through `SectionAnchor`; the search records a
// target and the screen scrolls the active ScrollView to it once the tab has
// rendered.
import type { ReactNode, RefObject } from "react";
import type {
  ScrollViewInstance,
  LayoutChangeEvent,
  ViewStyle,
} from "react-native";
import { View } from "react-native";

import type { SettingsTab } from "./settings-tabs";

interface SectionOffset {
  tab: SettingsTab;
  y: number;
}

const offsets = new Map<string, SectionOffset>();

export function registerSectionOffset(
  id: string,
  tab: SettingsTab,
  y: number
): void {
  offsets.set(id, { tab, y });
}

// Wraps a settings section so its scroll offset is known to the search. The
// optional style carries the parent card's `gap` when the anchor sits inside a
// card whose children would otherwise lose their spacing to this wrapper.
export function SectionAnchor({
  afterId,
  children,
  id,
  style,
  tab,
}: {
  // The id of an enclosing anchor, when this section is nested inside a card
  // that is itself anchored (e.g. the email half of the identity card). The
  // offset is the parent's content offset plus this view's local y.
  afterId?: string;
  children: ReactNode;
  id: string;
  style?: ViewStyle;
  tab: SettingsTab;
}) {
  const onLayout = (event: LayoutChangeEvent) => {
    const parent = afterId ? offsets.get(afterId) : undefined;
    registerSectionOffset(
      id,
      tab,
      (parent?.y ?? 0) + event.nativeEvent.layout.y
    );
  };
  return (
    <View onLayout={onLayout} style={style}>
      {children}
    </View>
  );
}

let activeCancel: (() => void) | null = null;

// Scrolls the section's owning tab ScrollView to it once it has been laid out.
// Offsets are measured after render, so a deep link or search selection that
// requests a scroll polls briefly until the offset and the ref both exist,
// then scrolls. Starting a new request cancels any prior pending poll, and the
// returned cleanup cancels this request on unmount or navigation.
export function scrollToSection(
  sectionId: string,
  refs: Record<SettingsTab, RefObject<ScrollViewInstance | null>>
): () => void {
  activeCancel?.();
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => {
    cancelled = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (activeCancel === cancel) {
      activeCancel = null;
    }
  };
  activeCancel = cancel;

  let attempts = 0;
  const tick = () => {
    if (cancelled) {
      return;
    }
    const target = offsets.get(sectionId);
    const ref = target ? refs[target.tab] : null;
    if (target && ref?.current) {
      ref.current.scrollTo({ animated: true, y: Math.max(0, target.y - 12) });
      cancel();
      return;
    }
    attempts += 1;
    if (attempts < 24) {
      timer = setTimeout(tick, 50);
    } else {
      cancel();
    }
  };
  tick();
  return cancel;
}
