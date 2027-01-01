import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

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
const renderedImages: {
  cachePolicy?: string;
  onError?: () => void;
  source: unknown;
}[] = [];

mock.module("@shopify/flash-list", () => ({
  useRecyclingState: useState,
}));
mock.module("expo-image", () => ({
  Image: ({
    cachePolicy,
    onError,
    source,
  }: {
    cachePolicy?: string;
    onError?: () => void;
    source: unknown;
  }) => {
    renderedImages.push({ cachePolicy, onError, source });
    return <span data-image={JSON.stringify(source)} />;
  },
}));
mock.module("expo-linear-gradient", () => ({ LinearGradient: wrap }));
mock.module("lucide-react-native", () => ({
  Eye: icon,
  Flame: icon,
  Heart: icon,
  MessageSquare: icon,
}));
mock.module("react-native", () => ({
  Pressable: wrap,
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  Text: wrap,
  View: wrap,
  useWindowDimensions: () => ({ height: 840, width: 390 }),
}));
mock.module("@/assets/images/nomedia.png", () => ({ default: "no-media" }));
mock.module("@/components/avatar/user-avatar", () => ({
  UserAvatar: () => null,
}));
mock.module("@/features/feed/components/ai-generated-badge", () => ({
  AiGeneratedBadge: () => null,
}));
mock.module("@/features/feed/components/concealed-media-cover", () => ({
  ConcealedMediaCover: () => null,
}));
mock.module("@/features/home/components/profile-utils", () => ({
  getAuraFlameStyle: () => ({ color: "#fff", filled: false }),
}));
mock.module("@/features/home/components/user-badge", () => ({
  UserBadge: () => null,
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://asm.example",
}));
mock.module("./explore-badge", () => ({ ExploreBadge: () => null }));
mock.module("./explore-skeleton", () => ({
  LoadingGustTile: () => <span data-skeleton="true" />,
}));

const { ExploreGustTile } = await import("./explore-gust-tile");

test("ExploreGustTile falls back to no-media when a remote poster is missing or fails", async () => {
  renderedImages.length = 0;
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() =>
      root.render(
        <ExploreGustTile
          onPress={mock()}
          post={{
            userId: "author",
            createdAt: "2027-01-01T00:00:00Z",
            attachments: [
              { id: "https://example.org/gust.m3u8", type: "VIDEO" },
            ],
            id: "gust-missing",
          }}
        />
      )
    );
    expect(renderedImages.at(-1)?.source).toBe("no-media");
    expect(renderedImages.at(-1)?.cachePolicy).toBe("none");
    expect(host.querySelector("[data-skeleton]")).toBeNull();

    renderedImages.length = 0;
    await act(() =>
      root.render(
        <ExploreGustTile
          onPress={mock()}
          post={{
            userId: "author",
            createdAt: "2027-01-01T00:00:00Z",
            attachments: [
              {
                id: "https://example.org/gust.m3u8",
                thumbnailKey: "https://example.org/poster.jpg",
                type: "VIDEO",
              },
            ],
            id: "gust-error",
          }}
        />
      )
    );
    expect(renderedImages.at(-1)?.source).toEqual({
      uri: "https://example.org/poster.jpg",
    });
    expect(host.querySelector("[data-skeleton]")).not.toBeNull();
    await act(() => renderedImages.at(-1)?.onError?.());
    expect(renderedImages.at(-1)?.source).toBe("no-media");
    expect(renderedImages.at(-1)?.cachePolicy).toBe("none");
    expect(host.querySelector("[data-skeleton]")).toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});
