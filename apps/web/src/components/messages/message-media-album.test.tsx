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
mock.module("@/components/home/feedview/custom-video-player", () => ({
  CustomVideoPlayer: ({
    src,
    onCloseInline,
  }: {
    src: string;
    onCloseInline: () => void;
  }) => (
    <button type="button" aria-label="Close video" onClick={onCloseInline}>
      {src}
    </button>
  ),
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

const renderClip = (ephemeral: boolean) => (
  <MessageMediaAlbum
    ephemeral={ephemeral}
    content={{
      type: "media",
      content: "On the way",
      attachments: [
        { kind: "video", url: "/api/media/clip", width: 1280, height: 720 },
      ],
    }}
    mine={false}
    messageId="movie"
  />
);

test("videos show the poster and original action before mounting a player, except for incognito downloads", async () => {
  const node = document.createElement("div");
  const root = createRoot(node);
  try {
    await act(() => root.render(renderClip(false)));
    expect(node.querySelector("video")).toBeNull();
    expect(node.querySelector("img")?.getAttribute("src")).toBe(
      "/api/media/clip?thumb=1"
    );
    expect(node.querySelector("a[download]")?.getAttribute("href")).toBe(
      "/api/media/download/clip"
    );
    expect(node.textContent).toContain("HD");
    expect(node.textContent).toContain("On the way");
    await act(() => root.render(renderClip(true)));
    expect(node.querySelector("a[download]")).toBeNull();
    expect(
      node.querySelector('button[aria-label="Play video"]')
    ).not.toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});

test("playing another video restores the first poster and closing restores both download actions", async () => {
  const node = document.createElement("div");
  const root = createRoot(node);
  try {
    await act(() =>
      root.render(
        <MessageMediaAlbum
          ephemeral={false}
          content={{
            type: "media",
            attachments: [
              { kind: "video", url: "/api/media/first" },
              { kind: "video", url: "/api/media/second" },
            ],
          }}
          mine={false}
          messageId="clips"
        />
      )
    );
    const play = () =>
      node
        .querySelector<HTMLButtonElement>('button[aria-label="Play video"]')
        ?.click();
    const close = () =>
      node.querySelector<HTMLButtonElement>('button[aria-label="Close video"]');
    await act(play);
    expect(close()?.textContent).toBe("/api/media/first");
    await act(play);
    expect(close()?.textContent).toBe("/api/media/second");
    expect(node.querySelectorAll("a[download]")).toHaveLength(1);
    await act(() => close()?.click());
    expect(close()).toBeNull();
    expect(node.querySelectorAll("a[download]")).toHaveLength(2);
  } finally {
    await act(() => root.unmount());
  }
});
