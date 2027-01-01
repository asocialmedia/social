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

let intervalCount = 0;
let clearedCount = 0;
const realSetInterval = globalThis.setInterval;
const realClearInterval = globalThis.clearInterval;
globalThis.setInterval = ((fn: TimerHandler, ms?: number) => {
  intervalCount += 1;
  return realSetInterval(fn, ms);
}) as typeof setInterval;
globalThis.clearInterval = ((id?: ReturnType<typeof setInterval>) => {
  clearedCount += 1;
  realClearInterval(id);
}) as typeof clearInterval;

afterAll(() => {
  globalThis.setInterval = realSetInterval;
  globalThis.clearInterval = realClearInterval;
});

mock.module("expo", () => ({ useEventListener: () => {} }));
mock.module("react-native", () => ({ AppState: { currentState: "active" } }));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user: { id: "viewer-1" } }),
}));
mock.module("../lib/network-learning", () => ({
  trackNetworkObservation: mock(),
}));

const { useNetworkPlayback } = await import("./use-network-playback");

function Probe({ token, visible }: { token?: string; visible: boolean }) {
  useNetworkPlayback(
    {
      id: "post-1",
      userId: "author",
      createdAt: "2027-01-01T00:00:00Z",
      networkRecommendationToken: token,
    },
    {} as Parameters<typeof useNetworkPlayback>[1],
    visible
  );
  return null;
}

test("useNetworkPlayback skips polling off-screen or without a recommendation token", async () => {
  intervalCount = 0;
  clearedCount = 0;
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => root.render(<Probe token="tok-1" visible={false} />));
    expect(intervalCount).toBe(0);

    await act(() => root.render(<Probe visible />));
    expect(intervalCount).toBe(0);

    await act(() => root.render(<Probe token="tok-1" visible />));
    expect(intervalCount).toBe(1);

    await act(() => root.render(<Probe token="tok-1" visible={false} />));
    expect(clearedCount).toBeGreaterThanOrEqual(1);
  } finally {
    await act(() => root.unmount());
  }
});
