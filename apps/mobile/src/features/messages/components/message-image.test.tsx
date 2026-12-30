import { afterAll, expect, jest, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import type { PropsWithChildren } from "react";
import { createRoot } from "react-dom/client";

const identity = { mediaCookie: null as string | null, userId: "alice" };
const getCookie = mock((): Promise<string | null> => Promise.resolve(null));
mock.module("@/features/messages/state/message-identity", () => ({
  useMessagesIdentity: () => identity,
}));
mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: { getCookie },
}));
mock.module("@/theme", () => ({
  BRAND_COLORS: {},
  useAppTheme: () => ({ theme: {} }),
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://asm.test",
}));
mock.module("@/lib/interaction/haptics", () => ({ haptic: mock() }));
mock.module("@/components/feedback/use-skeleton-pulse", () => ({
  useSkeletonPulse: mock(),
}));
mock.module("lucide-react-native", () => ({
  BellOff: mock(),
  Check: mock(),
  CheckCheck: mock(),
}));
mock.module("expo-linear-gradient", () => ({ LinearGradient: mock() }));
const Surface = ({ children }: PropsWithChildren) => <div>{children}</div>;
mock.module("react-native", () => ({
  Pressable: ({ onPress }: { onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      Retry
    </button>
  ),
  StyleSheet: { create: Object },
  Text: Surface,
  View: Surface,
}));
mock.module("react-native-reanimated", () => ({
  default: { View: () => "loading" },
  useAnimatedStyle: mock(),
}));
mock.module("expo-image", () => ({
  Image: ({
    source,
    onDisplay,
    onError,
  }: {
    source: { headers?: { cookie: string } } | null;
    onDisplay: () => void;
    onError: () => void;
  }) =>
    onDisplay ? (
      <div>
        <button type="button" className="display" onClick={onDisplay}>
          {source?.headers?.cookie}
        </button>
        <button type="button" className="error" onClick={onError}>
          Fail
        </button>
      </div>
    ) : null,
}));

const { MessageImage } = await import("./messages-primitives");

const dom = new Window();
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  window: dom,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value,
    writable: true,
  });
}
afterAll(async () => {
  await dom.happyDOM.close();
  for (const [key, descriptor] of originals) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("a missing session reaches retry, refreshes the source and displays the recovered image", async () => {
  const node = document.createElement("div");
  const root = createRoot(node);
  try {
    await act(async () => {
      root.render(<MessageImage source="/api/media/photo" style={{}} />);
      await Promise.resolve();
    });
    expect(node.textContent).toBe("Retry");
    getCookie.mockResolvedValueOnce("session_token=one");
    await act(async () => {
      node.querySelector("button")?.click();
      await Promise.resolve();
    });
    expect(node.textContent).toContain("session_token=one");
    await act(() => node.querySelector<HTMLButtonElement>(".error")?.click());
    expect(node.textContent).toBe("Retry");
    getCookie.mockResolvedValueOnce("session_token=two");
    await act(async () => {
      node.querySelector("button")?.click();
      await Promise.resolve();
    });
    await act(() => node.querySelector<HTMLButtonElement>(".display")?.click());
    expect(node.textContent).toContain("session_token=two");
    expect(node.textContent).not.toContain("loading");
  } finally {
    await act(() => root.unmount());
  }
});

test("hung requests time out and a new session starts cleanly", async () => {
  jest.useFakeTimers();
  const node = document.createElement("div");
  const root = createRoot(node);
  const render = () =>
    root.render(<MessageImage source="/api/media/photo" style={{}} />);
  try {
    identity.mediaCookie = "session_token=old";
    await act(render);
    await act(() => {
      jest.advanceTimersByTime(15_000);
    });
    expect(node.textContent).toBe("Retry");
    identity.mediaCookie = "session_token=new";
    await act(render);
    expect(node.textContent).toContain("session_token=new");
    await act(() => node.querySelector<HTMLButtonElement>(".display")?.click());
    await act(() => {
      jest.advanceTimersByTime(15_000);
    });
    expect(node.textContent).not.toContain("Retry");
    identity.mediaCookie = null;
    getCookie.mockImplementationOnce(() => Promise.race([]));
    await act(render);
    await act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(node.textContent).toBe("Retry");
  } finally {
    await act(() => root.unmount());
    jest.useRealTimers();
    identity.mediaCookie = null;
  }
});
