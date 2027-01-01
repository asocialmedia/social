import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act, createContext, useState } from "react";
import type { MouseEventHandler, ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { setFeedMediaActive, setVisiblePostIds } from "../lib/visible-posts";
import { youtubePlayerSource } from "../lib/youtube-player";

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
afterAll(async () => {
  mock.restore();
  await dom.happyDOM.close();
  for (const [key, descriptor] of originals) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

const wrap = ({ children }: { children: ReactNode }) => children;
const icon = () => null;
const openExternalUrl = mock();
const feed = "youtube-feed";
const videoId = "jNQXAC9IVRw";
const url = `https://www.youtube.com/watch?v=${videoId}`;
const applicationId = "cc.asocialmedia.test";
mock.module("@shopify/flash-list", () => ({
  useMappingHelper: () => ({ getMappingKey: (key: string) => key }),
  useRecyclingState: useState,
}));
mock.module("react-native", () => ({
  Pressable: ({
    accessibilityLabel,
    children,
    onPress,
  }: {
    accessibilityLabel: string;
    children: ReactNode | ((state: { pressed: boolean }) => ReactNode);
    onPress: MouseEventHandler<HTMLButtonElement>;
  }) => (
    <button type="button" aria-label={accessibilityLabel} onClick={onPress}>
      {typeof children === "function" ? children({ pressed: false }) : children}
    </button>
  ),
  View: ({
    children,
    onStartShouldSetResponder,
  }: {
    children: ReactNode;
    onStartShouldSetResponder?: () => boolean;
  }) =>
    onStartShouldSetResponder?.() ? (
      <div data-responder="true">{children}</div>
    ) : (
      children
    ),
  Text: wrap,
  StyleSheet: { create: Object },
  Platform: { OS: "android" },
}));
mock.module("expo-application", () => ({ applicationId }));
let failPreview: (() => void) | undefined;
mock.module("expo-image", () => ({
  Image: ({ onError }: { onError?: () => void }) => {
    failPreview = onError;
    return <span data-preview="true" />;
  },
}));
mock.module("lucide-react-native", () => ({ ArrowUpRight: icon, Play: icon }));
mock.module("react-native-svg", () => ({ default: icon, Path: icon }));
mock.module("@/components/surface/gradient-3d", () => ({ Gradient3D: wrap }));
mock.module("@/lib/interaction/open-url", () => ({ openExternalUrl }));
mock.module("@/theme", () => ({
  useAppTheme: () => ({ theme: {}, isDark: true }),
}));
mock.module("./site-icon", () => ({ SiteIcon: icon }));
mock.module("./post-media", () => ({ FeedMediaScope: createContext(feed) }));
mock.module("@/lib/lifecycle/use-screen-foreground", () => ({
  useScreenForeground: () => true,
}));
mock.module("react-native-webview", () => ({
  WebView: ({
    source,
    onError,
  }: {
    source: { uri: string };
    onError: () => void;
  }) => (
    <button type="button" data-player={source.uri} onClick={onError}>
      Simulate load failure
    </button>
  ),
}));
const { PostLinkEmbeds } = await import("./post-link-embeds");

test("YouTube loads only a validated ID with the native app identity", () => {
  expect(youtubePlayerSource("../watch?v=", applicationId)).toBeNull();
  expect(youtubePlayerSource(videoId, applicationId)).toEqual({
    headers: { Referer: "https://cc.asocialmedia.test/" },
    uri: "https://www.youtube-nocookie.com/embed/jNQXAC9IVRw?autoplay=1&playsinline=1&controls=1&rel=0",
  });
});

test("play and retry stay in the post and scrolling away releases the player", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const openPost = mock();
  const click = async (selector: string) => {
    const button = host.querySelector<HTMLButtonElement>(selector);
    if (!button) {
      throw new Error(`Missing button ${selector}`);
    }
    await act(() => button.click());
  };
  const player = () => host.querySelector<HTMLElement>("[data-player]");
  setFeedMediaActive(feed, true);
  setVisiblePostIds(new Set(["post"]));
  const post = document.createElement("div");
  post.append(host);
  post.addEventListener("click", openPost);
  try {
    await act(() =>
      root.render(
        <PostLinkEmbeds
          apiBase="https://example.org"
          postId="post"
          embeds={[{ title: "Zoo", type: "youtube", videoId, url }]}
        />
      )
    );
    expect(player()).toBeNull();
    await click('[aria-label="Play video: Zoo"]');
    expect(player()?.dataset.player).toContain(`/embed/${videoId}`);
    expect(player()?.closest("[data-responder]")).toBeTruthy();
    expect(openPost).not.toHaveBeenCalled();
    await click("[data-player]");
    expect(player()).toBeNull();
    await click('[aria-label="Retry video: Zoo"]');
    expect(player()).not.toBeNull();
    await act(() => setVisiblePostIds(new Set()));
    expect(player()).toBeNull();
    expect(openExternalUrl).not.toHaveBeenCalled();
    await click('[aria-label="Open on YouTube: Zoo"]');
    expect(openExternalUrl).toHaveBeenCalledWith(url);
  } finally {
    await act(() => root.unmount());
    setFeedMediaActive(feed, false);
    setVisiblePostIds(new Set());
  }
});

test("failed RSS art collapses to a working article link without a broken-image panel", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() =>
      root.render(
        <PostLinkEmbeds
          apiBase="https://example.org"
          postId="world:story"
          largeMedia
          embeds={[
            {
              type: "link",
              title: "News",
              url: "https://example.org/article",
              imageUrl: `https://asocialmedia.cc/api/world/image?key=${"a".repeat(64)}`,
            },
          ]}
        />
      )
    );
    expect(host.querySelector("[data-preview]")).not.toBeNull();
    await act(() => failPreview?.());
    expect(host.querySelector("[data-preview]")).toBeNull();
    expect(host.querySelector('[aria-label="Open link: News"]')).not.toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});
