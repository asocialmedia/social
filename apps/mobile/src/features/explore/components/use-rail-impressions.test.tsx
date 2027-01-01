import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";

const dom = new Window();
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  window: dom,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, value });
}
afterAll(async () => {
  mock.restore();
  await dom.happyDOM.close();
  for (const [key, descriptor] of originals) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

let vertical: (shown: boolean) => void;
let foreground: (() => void) | undefined;
const appState = {
  currentState: "active",
  addEventListener: (_event: string, listener: () => void) => {
    foreground = listener;
    return {
      remove: () => {
        foreground = undefined;
      },
    };
  },
};
mock.module("react-native", () => ({ AppState: appState }));
mock.module("react-native-reanimated", () => ({
  useSharedValue: (value: unknown) => ({ get: () => value }),
  useAnimatedReaction: (
    _read: unknown,
    react: (next: boolean, previous: boolean) => void
  ) => {
    vertical = (shown) => react(shown, !shown);
  },
}));
mock.module("react-native-worklets", () => ({
  scheduleOnRN: (run: (value: boolean) => void, value: boolean) => run(value),
}));
const { railInViewport } = await import("../lib/rail-visibility");
const { useRailImpressions } = await import("./use-rail-impressions");
test("the rail needs 70% of the tiles visible between header and viewport bottom", () => {
  expect(railInViewport(0, 100, 30, 600)).toBe(true);
  expect(railInViewport(-1, 100, 30, 600)).toBe(false);
  expect(railInViewport(530, 100, 30, 600)).toBe(true);
  expect(railInViewport(531, 100, 30, 600)).toBe(false);
  expect(railInViewport(30, 0, 30, 600)).toBe(false);
});
test("visible tiles need uninterrupted foreground time on both axes", async () => {
  const root = createRoot(document.createElement("div"));
  const record = mock();
  let rail!: ReturnType<typeof useRailImpressions>;
  function Probe({ enabled }: { enabled: boolean }) {
    rail = useRailImpressions(
      enabled,
      {} as Parameters<typeof useRailImpressions>[1],
      54,
      record
    );
    return null;
  }
  const first = { id: "first", userId: "author", createdAt: "2026-01-01" };
  const next = { ...first, id: "next" };
  const show = () =>
    rail.handleViewableItemsChanged({
      viewableItems: [
        { item: first, isViewable: true },
        { item: next, isViewable: false },
      ],
    });

  try {
    await act(() => root.render(<Probe enabled />));
    show();
    await Bun.sleep(350);
    expect(record).not.toHaveBeenCalled();
    vertical(true);
    vertical(false);
    await Bun.sleep(350);
    expect(record).not.toHaveBeenCalled();
    vertical(true);
    appState.currentState = "background";
    foreground?.();
    await Bun.sleep(350);
    expect(record).not.toHaveBeenCalled();
    appState.currentState = "active";
    foreground?.();
    await Bun.sleep(350);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith([first]);
    rail.handleViewableItemsChanged({
      viewableItems: [{ item: next, isViewable: true }],
    });
    await act(() => root.render(<Probe enabled={false} />));
    await Bun.sleep(350);
    expect(record).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
  }
});
