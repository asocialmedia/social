import { expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

import type { LinkEmbed } from "@/lib/link-embeds/shared";

import { YouTubeEmbed } from "./youtube-embed";

const embed: LinkEmbed = {
  title: "Me at the zoo",
  type: "youtube",
  url: "https://youtu.be/jNQXAC9IVRw",
  videoId: "jNQXAC9IVRw",
  videoAuthor: "jawed",
};

test("compact and full posters use the raised play control and a separate YouTube link", () => {
  for (const compact of [true, false]) {
    const html = renderToStaticMarkup(
      <YouTubeEmbed compact={compact} embed={embed} />
    );
    expect(html).toContain("btn-3d");
    expect(html).toContain('aria-label="Play video: Me at the zoo"');
    expect(html).toContain('aria-label="Open on YouTube: Me at the zoo"');
    expect(html).toContain('href="https://youtu.be/jNQXAC9IVRw"');
    expect(html).toContain("text-[#ff0033]");
    expect(html).not.toContain("<iframe");
  }
  expect(
    renderToStaticMarkup(
      <YouTubeEmbed embed={{ ...embed, videoId: "invalid" }} />
    )
  ).toBe("");
});

test("play activates the inline player without triggering the parent post", async () => {
  const dom = new Window();
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    IS_REACT_ACT_ENVIRONMENT: true,
    document: dom.document,
    window: dom,
  })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const post = document.createElement("article");
  const openPost = mock();
  post.addEventListener("click", openPost);
  const host = document.createElement("div");
  post.append(host);
  const root = createRoot(host);
  try {
    await act(() => root.render(<YouTubeEmbed embed={embed} />));
    await act(() => host.querySelector("button")?.click());
    const player = host.querySelector("iframe");
    expect(player?.src).toBe(
      "https://www.youtube-nocookie.com/embed/jNQXAC9IVRw?autoplay=1&playsinline=1&controls=1&rel=0"
    );
    expect(host.querySelector("button")).toBeNull();
    expect(openPost).not.toHaveBeenCalled();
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
