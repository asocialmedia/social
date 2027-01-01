import { afterEach, describe, expect, mock, test } from "bun:test";

import type { RefObject } from "react";
import type { ScrollViewInstance } from "react-native";

import type { SettingsTab } from "./settings-tabs";

mock.module("react-native", () => ({
  View: () => null,
}));

const { registerSectionOffset, scrollToSection } =
  await import("./settings-scroll");

function makeRefs(
  overrides: Partial<Record<SettingsTab, (y: number) => void>>
) {
  const scrollRef = (
    tab: SettingsTab
  ): RefObject<ScrollViewInstance | null> => ({
    current: overrides[tab]
      ? ({
          scrollTo: ({ y }: { animated?: boolean; y?: number }) => {
            overrides[tab]?.(y ?? 0);
          },
        } as unknown as ScrollViewInstance)
      : null,
  });
  return {
    account: scrollRef("account"),
    network: scrollRef("network"),
    personalization: scrollRef("personalization"),
    privacy: scrollRef("privacy"),
    profile: scrollRef("profile"),
    security: scrollRef("security"),
  };
}

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

describe("scrollToSection", () => {
  test("scrolls immediately when offset and ref are ready", () => {
    const scrollTo = mock();
    registerSectionOffset("test-immediate", "profile", 120);
    cleanup = scrollToSection(
      "test-immediate",
      makeRefs({ profile: scrollTo })
    );
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith(108);
  });

  test("clamps offsets near the top to zero", () => {
    const scrollTo = mock();
    registerSectionOffset("test-top", "account", 4);
    cleanup = scrollToSection("test-top", makeRefs({ account: scrollTo }));
    expect(scrollTo).toHaveBeenCalledWith(0);
  });

  test("cancels pending scroll polling when cleanup runs", async () => {
    const scrollTo = mock();
    const cancel = scrollToSection(
      "test-cancelled",
      makeRefs({ privacy: scrollTo })
    );
    cancel();
    registerSectionOffset("test-cancelled", "privacy", 240);
    await Bun.sleep(90);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  test("superseding a pending scroll cancels the earlier target", async () => {
    const firstScroll = mock();
    const secondScroll = mock();
    const refs = makeRefs({ privacy: firstScroll, security: secondScroll });
    scrollToSection("test-first-pending", refs);
    registerSectionOffset("test-second-ready", "security", 80);
    cleanup = scrollToSection("test-second-ready", refs);
    registerSectionOffset("test-first-pending", "privacy", 300);
    await Bun.sleep(90);
    expect(firstScroll).not.toHaveBeenCalled();
    expect(secondScroll).toHaveBeenCalledWith(68);
  });
});
