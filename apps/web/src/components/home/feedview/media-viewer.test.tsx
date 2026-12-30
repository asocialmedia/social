import { afterAll, expect, mock, test } from "bun:test";

import { mastodonAttachmentPath } from "@asm/protocols/discovery";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import type { ComponentProps } from "react";

import type { Media } from "@/lib/types";

mock.module("next/navigation", () => ({ useRouter: () => ({}) }));
mock.module("@/app/(main)/session-provider", () => ({
  useSession: () => ({ user: null }),
}));
mock.module("@/lib/gooey-toast", () => ({
  useToast: () => ({ toast: mock() }),
}));
mock.module("next/image", () => ({
  default: ({
    alt,
    className,
    onLoad,
    onError,
    src,
  }: ComponentProps<"img">) => (
    // oxlint-disable-next-line next/no-img-element -- Test double for next/image with explicit load and error events.
    <img
      alt={alt}
      className={className}
      onLoad={onLoad}
      onError={onError}
      data-src={src}
    />
  ),
}));
const { createRoot } = await import("react-dom/client");
const { default: MediaViewer } = await import("./media-viewer");

const dom = new Window({ url: "http://localhost/" });
const beacon = mock(() => true);
Object.defineProperty(dom.navigator, "sendBeacon", { value: beacon });
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  document: dom.document,
  window: dom,
  navigator: dom.navigator,
  IS_REACT_ACT_ENVIRONMENT: true,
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
test("gallery taps, arrow keys and swipes keep the thumbnail and navigation in sync", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const client = new QueryClient();
  const navigate = mock((_index: number) => {});
  const media = ["first", "second", "third"].map(
    (id) => ({ id, type: "IMAGE", altText: id }) as Media
  );
  const selected = () =>
    host.querySelector('[aria-label="Media thumbnails"] [aria-current="true"]');
  try {
    await act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <MediaViewer
            media={media}
            standalone
            isOpen
            onClose={mock()}
            onNavigate={navigate}
          />
        </QueryClientProvider>
      )
    );
    expect(selected()?.getAttribute("title")).toBe("first");
    expect(host.querySelector('[aria-label="Next media"]')).toBeNull();
    await act(() => {
      host
        .querySelector<HTMLButtonElement>('[aria-label="Go to media 2 of 3"]')
        ?.click();
    });
    expect(selected()?.getAttribute("title")).toBe("second");
    await act(() => {
      selected()?.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          key: "ArrowRight",
        })
      );
    });
    expect(selected()?.getAttribute("title")).toBe("third");
    expect(selected()?.getAttribute("tabindex")).toBe("0");
    const swipe = (type: string, clientX: number, clientY: number) => {
      const event = new window.Event(type, { bubbles: true, cancelable: true });
      const touches = { length: 1, item: () => ({ clientX, clientY }) };
      Object.assign(event, { touches, changedTouches: touches });
      host.querySelector("[data-media-gallery]")?.dispatchEvent(event);
    };
    await act(() => {
      swipe("touchstart", 40, 100);
      swipe("touchend", 100, 200);
    });
    expect(selected()?.getAttribute("title")).toBe("third");
    await act(() => {
      swipe("touchstart", 40, 100);
      swipe("touchend", 140, 105);
    });
    expect(selected()?.getAttribute("title")).toBe("second");
    expect(navigate.mock.calls).toEqual([[1], [2], [1]]);
  } finally {
    await act(() => root.unmount());
    client.clear();
  }
});

test("transcript highlights the current line and only seeks within the clip", async () => {
  const { VideoTranscriptSidebar } =
    await import("@/components/media/video-transcript-sidebar");
  const host = document.createElement("div");
  const root = createRoot(host);
  const client = new QueryClient();
  const seek = mock((_seconds: number) => {});
  client.setQueryData(
    ["video-transcript", "clip"],
    [
      { start: 4, end: 7, text: "Current" },
      { start: 20, end: 25, text: "Beyond the clip" },
    ]
  );
  try {
    await act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <VideoTranscriptSidebar
            currentTime={5}
            duration={15}
            mediaId="clip"
            onSeek={seek}
          />
        </QueryClientProvider>
      )
    );
    expect(host.querySelector('[aria-label="Search transcript"]')).toBeTruthy();
    const live = host.querySelector<HTMLButtonElement>(
      'button[aria-current="true"]'
    );
    const disabled = host.querySelector<HTMLButtonElement>("button:disabled");
    expect(live?.textContent).toContain("Current");
    expect(disabled?.textContent).toContain("Beyond the clip");
    live?.click();
    disabled?.click();
    expect(seek.mock.calls).toEqual([[4]]);
  } finally {
    await act(() => root.unmount());
    client.clear();
  }
});

test("a viewer refresh preserves loaded photos, retrying a failed Mastodon revision only once", async () => {
  const rootNode = document.createElement("div");
  const root = createRoot(rootNode);
  const client = new QueryClient();
  const id = "https://mastodon.online/users/reader/statuses/42";
  const url = (index: number) =>
    mastodonAttachmentPath(id, "2026-12-28T04:41:05.492Z", index);
  const draw = () =>
    act(() => {
      const media = [0, 1].map(
        (index) =>
          ({
            id: url(index),
            type: "IMAGE",
            altText: "Bird",
            thumbnailKey: null,
          }) as Media
      );
      root.render(
        <QueryClientProvider client={client}>
          <MediaViewer media={media} standalone isOpen onClose={mock()} />
        </QueryClientProvider>
      );
    });
  const photo = () => rootNode.querySelector('img[alt="Bird"]');
  async function fire(type: string) {
    await act(() => {
      photo()?.dispatchEvent(new window.Event(type));
    });
  }
  try {
    await draw();
    const first = photo();
    expect(first?.dataset.src).toBe(url(0));
    await fire("load");
    await draw();
    expect(photo()).toBe(first);
    expect(photo()?.classList.contains("opacity-100")).toBe(true);
    await act(() => {
      rootNode
        .querySelector<HTMLButtonElement>('[aria-label="Go to media 2 of 2"]')
        ?.click();
    });
    const second = photo();
    expect(second?.dataset.src).toBe(url(1));
    await fire("error");
    expect(rootNode.textContent).not.toContain("Media didn’t load");
    await act(async () => {
      await Bun.sleep(1100);
    });
    expect(photo()).not.toBe(second);
    expect(photo()?.dataset.src).toBe(url(1));
    await fire("error");
    expect(rootNode.textContent).toContain("Media didn’t load");
    expect(photo()?.classList.contains("opacity-0")).toBe(true);
    await act(() => {
      [...rootNode.querySelectorAll("button")]
        .find((el) => el.textContent === "Try again")
        ?.click();
    });
    await fire("load");
    expect(photo()?.classList.contains("opacity-100")).toBe(true);
    expect(rootNode.textContent).not.toContain("Media didn’t load");
  } finally {
    await act(() => root.unmount());
    client.clear();
  }
});

test("a Latest clip keeps its usable poster and player through a failed progressive read", async () => {
  const { VideoPreview } = await import("./media-previews");
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() =>
      root.render(
        <VideoPreview
          media={{
            id: "local-video",
            type: "VIDEO",
            mimeType: "video/mp4",
            width: 470,
            height: 270,
          }}
        />
      )
    );
    const player = host.querySelector("video");
    const poster = host.querySelector<HTMLImageElement>(
      'img[alt="Video preview"]'
    );
    expect(poster?.dataset.src).toBe("/api/media/local-video?thumb=1");
    expect(player).toBeTruthy();
    await act(() => {
      player?.dispatchEvent(
        new window.MouseEvent("mouseover", { bubbles: true })
      );
    });
    expect(player?.getAttribute("src")).toBe(
      "/api/media/local-video/v/mp4-h264?d=4"
    );
    const fail = () => {
      player?.dispatchEvent(new window.Event("error"));
    };
    await act(fail);
    expect(player?.getAttribute("src")).toBe("/api/media/local-video");
    await act(fail);
    expect(host.querySelector("video")).toBe(player);
    expect(host.querySelector('img[alt="Video preview"]')).toBe(poster);
    expect(host.querySelector('img[alt="Video unavailable"]')).toBeNull();
    await act(() => {
      poster?.dispatchEvent(new window.Event("error"));
    });
    expect(host.querySelector('img[alt="Video unavailable"]')).toBeTruthy();
    await act(() => {
      player?.dispatchEvent(new window.Event("playing"));
    });
    expect(host.querySelector('img[alt="Video unavailable"]')).toBeNull();
  } finally {
    await act(() => root.unmount());
  }
  expect(beacon).toHaveBeenCalledTimes(1);
  expect(beacon).toHaveBeenCalledWith(
    "/api/media/playback",
    expect.stringContaining('"surface":"inline"')
  );
});
