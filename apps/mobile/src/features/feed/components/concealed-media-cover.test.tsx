import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

const dom = new Window();
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  document: dom.document,
  window: dom,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, value });
}
afterAll(async () => {
  mock.restore();
  await dom.happyDOM.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

const base = "https://example.test";
const getCookie = mock(() => "fixture");
const platform = { OS: "android", Version: 36 };
let viewer = "first";
mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: { getCookie },
}));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user: { id: viewer } }),
}));
mock.module("@/lib/network/api-env", () => ({ getApiBaseUrl: () => base }));
mock.module("@/theme", () => ({ useAppTheme: () => ({ isDark: false }) }));
mock.module("expo-linear-gradient", () => ({
  LinearGradient: () => <div data-fallback="" />,
}));
mock.module("react-native", () => ({
  Platform: platform,
  StyleSheet: { absoluteFill: {}, create: (styles: unknown) => styles },
  View: ({ children, style }: { children?: ReactNode; style: unknown }) => (
    <div data-style={JSON.stringify(style)}>{children}</div>
  ),
}));
interface Sample {
  onError: () => void;
  onLoad: (event: {
    source: { isAnimated: boolean; mediaType: string };
  }) => void;
  source: { uri: string; headers?: { Cookie: string } };
  cachePolicy: string;
  autoplay: boolean;
}
const draws: Sample[] = [];
mock.module("expo-image", () => ({
  Image: (props: Sample) => {
    draws.push(props);
    return <div data-image="" />;
  },
}));
const { ConcealedMediaCover } = await import("./concealed-media-cover");

test("covers use an inline preview first, isolate recycled load events and keep a fallback after a failed poster", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const show = (id: string, blurDataUrl?: string) =>
    act(() => {
      root.render(
        <ConcealedMediaCover
          apiBase={base}
          media={{ type: "IMAGE", id, blurDataUrl }}
        />
      );
    });
  const ready = () => host.innerHTML.includes("opacity&quot;:1");
  const loaded = { source: { isAnimated: false, mediaType: "image/png" } };
  try {
    const preview = "data:image/webp;base64,AAAA";
    await show("one", preview);
    expect(getCookie).not.toHaveBeenCalled();
    const inline = draws.at(-1);
    expect(inline?.source).toEqual({ uri: preview });
    expect(host.innerHTML).toContain("blur&quot;:7");
    expect(ready()).toBe(false);
    await act(() => inline?.onLoad(loaded));
    expect(ready()).toBe(true);
    await act(() => inline?.onError());
    const poster = draws.at(-1);
    expect(poster?.source.headers?.Cookie).toBe("fixture");
    expect(poster?.autoplay).toBe(false);
    expect(poster?.cachePolicy).toBe("none");
    await show("https://cdn.example/photo");
    expect(draws.at(-1)?.source.headers).toBeUndefined();
    await act(() => poster?.onLoad(loaded));
    expect(ready()).toBe(false);
    await act(() => draws.at(-1)?.onLoad(loaded));
    expect(ready()).toBe(true);
    viewer = "second";
    await show("https://cdn.example/photo");
    expect(ready()).toBe(false);
    await act(() => draws.at(-1)?.onError());
    expect(host.querySelector("[data-fallback]")).not.toBeNull();
    expect(ready()).toBe(false);
    platform.Version = 30;
    await show("two");
    expect(host.querySelector("[data-image]")).toBeNull();
    expect(host.querySelector("[data-fallback]")).not.toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});
