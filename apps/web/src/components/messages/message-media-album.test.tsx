import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";

mock.module("@/app/(main)/session-provider", () => ({ useSession: mock() }));
mock.module("@/lib/messages/client", () => ({
  acknowledgeViewOnceSeen: mock(),
  closeViewOnceMedia: mock(),
  fetchViewOnceReceipt: mock(),
  openViewOnceMedia: mock(),
}));
const { MessageMediaAlbum } = await import("./message-media-album");
const visible = new Set<() => void>();
class Observer {
  private readonly show;
  constructor(listener: (entries: { isIntersecting: boolean }[]) => void) {
    this.show = () => listener([{ isIntersecting: true }]);
  }
  observe() {
    visible.add(this.show);
  }
  disconnect() {
    visible.delete(this.show);
  }
}
const dom = new Window({ url: "https://asm.test" });
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  IntersectionObserver: Observer,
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

for (const count of [1, 2]) {
  test(`wait for visibility, then request ${count} high-priority image(s) with original fallback`, async () => {
    const node = document.createElement("div");
    const root = createRoot(node);
    const images = Array.from({ length: count }, (_, index) => ({
      url: `/api/media/photo${index}`,
      width: 1600,
    }));
    try {
      await act(() =>
        root.render(
          <MessageMediaAlbum
            content={{ type: "media", kind: "image", images }}
            mine={false}
            messageId="one"
          />
        )
      );
      expect(node.querySelector("img")).toBeNull();
      await act(() => {
        for (const show of visible) {
          show();
        }
      });
      expect(node.querySelectorAll("img")).toHaveLength(count);
      const first = node.querySelector("img");
      expect(first?.getAttribute("loading")).toBe("eager");
      expect(first?.getAttribute("fetchpriority")).toBe("high");
      expect(first?.getAttribute("src")).toContain(
        "/api/media/photo0/v/md-webp.webp"
      );
      await act(() => {
        first?.dispatchEvent(new window.Event("error"));
      });
      expect(node.querySelector("img")?.getAttribute("src")).toBe(
        "/api/media/photo0"
      );
    } finally {
      await act(() => root.unmount());
    }
    expect(visible.size).toBe(0);
  });
}
