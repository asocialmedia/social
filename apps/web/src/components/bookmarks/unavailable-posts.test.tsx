import { afterAll, expect, mock, test } from "bun:test";

import { unavailablePostDetails } from "@asm/protocols/discovery";
import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { UnavailablePosts } from "./unavailable-posts";

const dom = new Window({ url: "http://localhost:3000" });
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

test("Retry reloads once, Dismiss hides the notice and a changed count is announced", async () => {
  const host = dom.document.createElement("div");
  const root = createRoot(host as unknown as HTMLElement);
  const retry = mock(() => null);
  const render = (count: number, retrying = false, mastodon = 0) =>
    act(() =>
      root.render(
        <UnavailablePosts
          notice={unavailablePostDetails({
            unavailableBluesky: count,
            unavailableMastodon: mastodon,
          })}
          retrying={retrying}
          onRetry={retry}
        />
      )
    );
  try {
    await render(2);
    expect(host.querySelector("aside")?.className).toContain(
      "bluesky-3d-surface"
    );
    expect(host.textContent).toContain("2 Bluesky posts are unavailable.");
    const button = (name: string) =>
      [...host.querySelectorAll("button")].find(
        (item) => item.textContent === name
      );
    await act(() => button("Retry")?.click());
    expect(retry).toHaveBeenCalledTimes(1);
    await render(2, true);
    expect(button("Retrying…")?.disabled).toBe(true);
    await act(() => host.querySelector("button[aria-label=Dismiss]")?.click());
    await render(2);
    expect(host.textContent).toBe("");
    expect(retry).toHaveBeenCalledTimes(1);
    await render(1);
    expect(host.textContent).toContain("1 Bluesky post is unavailable.");
    await render(0, false, 1);
    expect(host.querySelector("aside")?.className).toContain(
      "mastodon-3d-surface"
    );
    expect(host.textContent).toContain("1 Mastodon post is unavailable.");
    await render(1, false, 2);
    expect(host.querySelector("aside")?.className).toContain("bg-linear-to-r!");
    expect(host.querySelectorAll("output svg")).toHaveLength(2);
    expect(host.textContent).toContain("1 Bluesky post is unavailable.");
    expect(host.textContent).toContain("2 Mastodon posts are unavailable.");
    await render(0);
    expect(host.textContent).toBe("");
  } finally {
    await act(() => root.unmount());
  }
});
