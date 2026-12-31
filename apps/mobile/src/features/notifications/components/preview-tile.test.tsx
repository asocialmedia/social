import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

import type { NotificationMediaAuth } from "./preview-tile";

const dom = new Window();
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  window: dom,
})) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, value });
}
afterAll(async () => {
  await dom.happyDOM.close();
  for (const [key, descriptor] of original) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

interface ImageProps {
  source: { cacheKey: string; headers: Record<string, string>; uri: string };
  recyclingKey: string;
  onError: () => void;
}

const image = mock((props: ImageProps) => props.source.uri);
function lastRequest() {
  const call = image.mock.calls.at(-1);
  if (!call) {
    throw new Error("No preview request");
  }
  return call[0];
}
const wrap = ({ children }: { children: ReactNode }) => children;
mock.module("expo-image", () => ({ Image: image }));
mock.module("react-native", () => ({
  StyleSheet: { create: Object },
  View: wrap,
  Text: wrap,
  useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
}));
mock.module("lucide-react-native", () => ({ Play: () => null }));
mock.module("@/theme", () => ({
  useAppTheme: () => ({ theme: {} }),
  AVATAR_RING_SHADOWS: "",
  AVATAR_RING_SHADOWS_DARK: "",
}));
const { PreviewTile } = await import("./preview-tile");

test("a protected thumbnail waits for login, retries after refresh and isolates viewers", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const first = {
    apiBase: "https://asm.test",
    viewerId: "alice",
    cookie: "session_token=initial",
  };
  const render = (
    auth: NotificationMediaAuth | null,
    id = "attachment",
    type: "IMAGE" | "VIDEO" = "IMAGE"
  ) =>
    act(() => {
      root.render(<PreviewTile auth={auth} media={{ id, type, count: 1 }} />);
    });
  try {
    await render(null);
    await render({ ...first, cookie: "" });
    await render(first, "//other.test/image");
    expect(image).not.toHaveBeenCalled();
    await render(first);
    const request = lastRequest();
    expect(request.source.uri).toBe(
      "https://asm.test/api/media/attachment/v/thumb-webp.webp?d=4"
    );
    expect(request.source.headers).toEqual({
      cookie: first.cookie,
      authorization: "Bearer initial",
    });
    expect(request.recyclingKey).toBe(request.source.cacheKey);
    expect(request.recyclingKey).not.toContain("initial");
    await act(request.onError);
    expect(container.textContent).toBe("");
    await render(first);
    expect(container.textContent).toBe("");
    await render({ ...first, cookie: "session_token=refreshed" });
    const renewed = lastRequest();
    expect(renewed.source.headers.authorization).toBe("Bearer refreshed");
    expect(renewed.recyclingKey).toBe(request.recyclingKey);
    await render({
      ...first,
      viewerId: "bob",
      cookie: "session_token=another",
    });
    const other = lastRequest();
    expect(other.recyclingKey).not.toBe(request.recyclingKey);
    expect(other.source.headers.authorization).toBe("Bearer another");
    await render(first, "clip", "VIDEO");
    expect(container.textContent).toBe(
      "https://asm.test/api/media/clip?thumb=1"
    );
  } finally {
    await act(() => root.unmount());
  }
});
