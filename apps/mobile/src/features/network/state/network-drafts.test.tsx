import { expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";

mock.module("expo-network", () => ({}));
mock.module("react-native", () => ({ AppState: { currentState: "active" } }));
mock.module("@/components/feedback/toast", () => ({ toast: mock(() => {}) }));
mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: { getCookie: () => Promise.resolve("") },
}));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user: { id: "draft-test" } }),
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://example.test",
}));
const {
  GUEST_NETWORK_SETTINGS,
  useNetworkSettings,
  useNetworkStore,
  refreshNetworkSettings,
} = await import("./use-network-settings");

function Probe() {
  const editor = useNetworkSettings({ optimistic: true });
  const feed = useNetworkSettings();
  return (
    <>
      <span>
        {editor.settings.preferences.region}/{feed.settings.preferences.region}
      </span>
      {["US", "GB", "FR"].map((region) => (
        <button
          type="button"
          key={region}
          onClick={() => {
            void editor.save({ ...editor.settings.preferences, region });
          }}
        >
          {region}
        </button>
      ))}
    </>
  );
}

test("native switches show the newest draft, skip superseded writes and reject stale foreground reads", async () => {
  const dom = new Window();
  const originals = new Map<string, PropertyDescriptor | undefined>();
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
  const before = globalThis.fetch;
  const stale = Promise.withResolvers<Response>();
  const first = Promise.withResolvers<Response>();
  const writes: {
    revision: number;
    preferences: typeof GUEST_NETWORK_SETTINGS.preferences;
  }[] = [];
  globalThis.fetch = Object.assign(
    (_url: unknown, init?: RequestInit) => {
      if (!init?.body) {
        return stale.promise;
      }
      const payload: (typeof writes)[number] = JSON.parse(String(init.body));
      writes.push(payload);
      if (writes.length === 1) {
        return first.promise;
      }
      return Promise.resolve(
        Response.json({ ...GUEST_NETWORK_SETTINGS, ...payload, revision: 2 })
      );
    },
    { preconnect: before.preconnect }
  );
  const viewer = "draft-test";
  useNetworkStore
    .getState()
    .patch(viewer, { settings: GUEST_NETWORK_SETTINGS, updatedAt: Date.now() });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => root.render(<Probe />));
    let read: Promise<void> | undefined;
    await act(async () => {
      read = refreshNetworkSettings(viewer, true);
      host.querySelector("button")?.click();
      await Promise.resolve();
    });
    await act(() => host.querySelectorAll("button")[1]?.click());
    await act(() => host.querySelectorAll("button")[2]?.click());
    expect(host.querySelector("span")?.textContent).toBe("FR/auto");
    expect(writes).toHaveLength(1);
    await act(async () => {
      first.resolve(
        Response.json({
          ...GUEST_NETWORK_SETTINGS,
          preferences: writes[0]?.preferences,
          revision: 1,
        })
      );
      await Bun.sleep(15);
      stale.resolve(Response.json(GUEST_NETWORK_SETTINGS));
      await read;
    });
    expect(
      writes.map((item) => [item.preferences.region, item.revision])
    ).toEqual([
      ["US", 0],
      ["FR", 1],
    ]);
    expect(host.querySelector("span")?.textContent).toBe("FR/FR");
  } finally {
    await act(() => root.unmount());
    globalThis.fetch = before;
    for (const [key, value] of originals) {
      if (value) {
        Object.defineProperty(globalThis, key, value);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    }
    await dom.happyDOM.close();
  }
});
