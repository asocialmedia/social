import { expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import type { KlipyGif } from "@/components/comments/composer/klipy-gif-picker";

const upload = mock(() =>
  Promise.resolve({ status: "READY", mediaId: "media" })
);
mock.module("@/lib/media/media-upload-client", () => ({
  uploadMediaFile: upload,
}));
mock.module("@/lib/gooey-toast", () => ({ toast: mock() }));
mock.module("@/components/layouts/feedback/zeph-loader", () => ({
  ZephLoader: () => null,
}));
mock.module("@assets/general/zeph-add-sticker.webp", () => ({
  default: { width: 96, height: 96, src: "/test-sticker.webp" },
}));
mock.module("next/image", () => ({ default: () => null }));
mock.module("@/components/comments/composer/klipy-gif-picker", () => ({
  default: ({ onSelect }: { onSelect: (gif: KlipyGif) => void }) => (
    <button
      type="button"
      onClick={() =>
        onSelect({
          id: 1,
          slug: "wave",
          title: "Wave",
          preview: "preview",
          url: "https://example.org/wave.gif",
        })
      }
    >
      Wave
    </button>
  ),
}));
const { StickerPicker } = await import("./sticker-picker");
test("Community chat sends packaged artwork directly and saves converted GIFs", async () => {
  const dom = new Window();
  const globals = new Map<string, PropertyDescriptor | undefined>();
  const send = mock(() => Promise.resolve(true));
  const requests: string[] = [];
  const fetchMock = (path: string, options?: RequestInit) => {
    requests.push(path);
    if (path.startsWith("/api/stickers?")) {
      return Response.json({ items: [], nextCursor: null });
    }
    if (path === "/api/stickers") {
      expect(options?.body).toBe(
        JSON.stringify({ mediaId: "media", name: "wave" })
      );
      return Response.json({
        item: {
          id: "saved",
          name: "wave",
          mediaId: "media",
          animated: true,
          byteSize: 120,
          favorite: false,
          height: 30,
          width: 30,
          thumbnailUrl: "thumb",
          url: "image",
        },
      });
    }
    return new Response("GIF89a");
  };
  for (const [key, value] of Object.entries({
    IS_REACT_ACT_ENVIRONMENT: true,
    window: dom,
    document: dom.document,
    fetch: fetchMock,
  })) {
    globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  const root = createRoot(host as unknown as HTMLElement);
  const click = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find(
      (node) => node.textContent === label
    );
    if (!button) {
      throw new Error(label);
    }
    await act(async () => {
      button.click();
      await Bun.sleep(5);
    });
  };
  try {
    await act(() =>
      root.render(
        <StickerPicker
          canCreate
          conversationId="general"
          disabled={false}
          onSelectSticker={send}
          onSend={() => Promise.resolve(false)}
          replyTarget={null}
        />
      )
    );
    expect(host.querySelectorAll('[aria-label^="Zeph "]')).toHaveLength(24);
    await act(async () => {
      host.querySelector("button[aria-label='Zeph wave']")?.click();
      await Promise.resolve();
    });
    expect(send).toHaveBeenCalledWith("zeph:01-wave", expect.any(String));
    expect(upload).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
    await click("My stickers");
    await click("GIFs");
    await click("Wave");
    await click("Stickers");
    expect(requests).toContain("https://example.org/wave.gif");
    expect(upload).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("saved", expect.any(String));
    await click("My stickers");
    expect(
      host.querySelector('[aria-label="Send sticker wave"]')
    ).not.toBeNull();
  } finally {
    await act(() => root.unmount());
    await dom.happyDOM.close();
    for (const [key, descriptor] of globals) {
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    }
  }
});
