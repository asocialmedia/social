import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import type { PropsWithChildren } from "react";
import { createRoot } from "react-dom/client";

import type { MessageStreamOptions } from "../lib/realtime";

const cookie = mock(() => Promise.resolve("fixture"));
const purge = mock(() => Promise.resolve());
let stream: MessageStreamOptions;
const snapshot = { activeSession: null, serverNow: "2026-01-01", notices: [] };
const transport = mock(() => Promise.resolve(Response.json(snapshot)));
mock.module("react-native", () => ({
  View: "div",
  Text: "span",
  Pressable: ({
    children,
    onPress,
  }: PropsWithChildren<{ onPress: () => void }>) => (
    <button type="button" onClick={onPress}>
      {children}
    </button>
  ),
}));
mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: { getCookie: cookie },
}));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user: { id: "viewer" } }),
}));
mock.module("@/features/messages/state/message-cache", () => ({
  purgeCachedConversation: purge,
}));
mock.module("@/features/messages/state/use-messages-foreground", () => ({
  useMessagesForeground: () => true,
}));
mock.module("@/lib/lifecycle/telemetry", () => ({ logWarn: mock() }));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://fixture.invalid",
}));
mock.module("@/theme", () => ({ useAppTheme: () => ({ theme: {} }) }));
mock.module("../lib/incognito-introduction", () => ({
  acknowledgeNativeIncognitoIntroduction: mock(),
}));
mock.module("./messages-skeleton", () => ({
  ThreadSkeleton: () => <div>Opening</div>,
}));
mock.module("expo/fetch", () => ({ fetch: mock() }));
mock.module("../lib/realtime", () => ({
  readMessageStream: (options: MessageStreamOptions) => {
    stream = options;
    return Promise.resolve();
  },
}));

const { NativeChatLifecycleBoundary } =
  await import("./chat-lifecycle-context");
const originalFetch = globalThis.fetch;
const originals = new Map<string, PropertyDescriptor | undefined>();
let root: ReturnType<typeof createRoot>;
let container: HTMLElement;
beforeEach(() => {
  const dom = new Window();
  for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  }
  container = document.createElement("div");
  root = createRoot(container);
  transport.mockClear();
  cookie.mockClear();
  globalThis.fetch = Object.assign(transport, {
    preconnect: originalFetch.preconnect,
  });
});
afterEach(async () => {
  await act(() => root.unmount());
  globalThis.fetch = originalFetch;
  for (const [key, descriptor] of originals) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

async function openChat() {
  await act(() =>
    root.render(
      <NativeChatLifecycleBoundary conversationId="thread" onBack={mock()}>
        <div>History</div>
      </NativeChatLifecycleBoundary>
    )
  );
}

test("a rejected cookie read offers retry without issuing an anonymous request", async () => {
  cookie.mockRejectedValueOnce(new Error("storage unavailable"));
  await openChat();
  expect(container.textContent).toContain("Retry");
  expect(transport).not.toHaveBeenCalled();
  await act(() => container.querySelector("button")?.click());
  expect(cookie).toHaveBeenCalledTimes(2);
  expect(container.textContent).toBe("History");
});

test("history stays hidden until a clear has actually purged the cache", async () => {
  const gate = Promise.withResolvers<undefined>();
  purge.mockReturnValueOnce(gate.promise);
  transport.mockResolvedValueOnce(
    Response.json({ ...snapshot, clearedAt: "2026-01-01" })
  );
  await openChat();
  expect(container.textContent).toBe("Opening");
  await act(() => gate.resolve(undefined));
  expect(container.textContent).toBe("History");
});

test("a non-JSON membership rejection closes an already visible thread", async () => {
  await openChat();
  expect(container.textContent).toBe("History");
  transport.mockResolvedValueOnce(new Response("Forbidden", { status: 403 }));
  await act(() =>
    stream.onEvent({
      kind: "conversation.appearance.changed",
      conversationId: "thread",
    })
  );
  expect(container.textContent).not.toContain("History");
  expect(container.textContent).toContain("Retry");
});
