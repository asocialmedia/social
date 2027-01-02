import { expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";

const gif = {
  id: "one",
  preview: "https://example.test/small.webp",
  url: "https://example.test/full.gif",
  title: "Cat",
  slug: "cat",
};
const stale = Promise.withResolvers<{ gifs: (typeof gif)[] }>();
const get = mock((url: string) => ({
  json: () =>
    url.includes("trending") ? stale.promise : Promise.resolve({ gifs: [gif] }),
}));
mock.module("@/lib/ky", () => ({ default: { get } }));
mock.module("next/image", () => ({
  default: ({ src }: { src: string }) => <span data-preview={src} />,
}));
const { default: KlipyGifPicker } = await import("./klipy-gif-picker");

test("late trending results cannot replace a newer GIF search or its selected file", async () => {
  const dom = new Window();
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const root = createRoot(document.body);
  const select = mock();
  try {
    await act(() => root.render(<KlipyGifPicker query="" onSelect={select} />));
    await act(() => Bun.sleep(10));
    expect(get).toHaveBeenCalledTimes(1);
    await act(() =>
      root.render(<KlipyGifPicker query="cat & dog" onSelect={select} />)
    );
    await act(() => Bun.sleep(350));
    await act(async () => {
      stale.resolve({ gifs: [] });
      await stale.promise;
    });
    expect(get).toHaveBeenLastCalledWith(
      "/api/gifs/search?q=cat%20%26%20dog",
      expect.anything()
    );
    expect(document.querySelector("[data-preview]")?.dataset.preview).toBe(
      gif.preview
    );
    await act(() =>
      document.querySelector<HTMLButtonElement>("button")?.click()
    );
    expect(select).toHaveBeenCalledWith(gif);
    const close = mock();
    await act(() =>
      root.render(<KlipyGifPicker onSelect={select} onClose={close} />)
    );
    await act(() =>
      document
        .querySelector<HTMLButtonElement>('[aria-label="Close GIF picker"]')
        ?.click()
    );
    expect(close).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
    await dom.happyDOM.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    }
  }
});
