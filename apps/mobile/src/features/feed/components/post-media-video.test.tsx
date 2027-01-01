import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

import {
  setAutoplayPostId,
  setFeedMediaActive,
  setVisiblePostIds,
} from "../lib/visible-posts";
import { useMediaPreviewStore } from "../state/media-preview-store";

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
const playerSources: unknown[] = [];
const renderedImages: {
  cachePolicy?: string;
  onError?: () => void;
  source: unknown;
}[] = [];
const playerInstance = {
  bufferOptions: undefined as unknown,
  currentTime: 0,
  duration: 0,
  muted: true,
  pause: mock(),
  play: mock(),
  playing: false,
  replay: mock(),
  status: "idle",
  timeUpdateEventInterval: 0.25,
};

mock.module("@shopify/flash-list", () => ({
  useRecyclingState: (initial: unknown) => {
    const [value, setValue] = useState(initial);
    return [value, (next: unknown) => setValue(next)];
  },
}));
mock.module("expo", () => ({
  requireOptionalNativeModule: () => ({ directPhoto: true }),
  requireNativeView:
    () =>
    ({ photo }: { photo: unknown }) => {
      renderedImages.push({ source: photo });
      return <span data-direct="yes" />;
    },
  useEventListener: () => {},
}));
mock.module("expo-audio", () => ({
  useAudioPlayer: () => ({
    currentTime: 0,
    duration: 0,
    pause: mock(),
    play: mock(),
    playing: false,
    seekTo: () => {},
  }),
  useAudioPlayerStatus: () => ({
    currentTime: 0,
    didJustFinish: false,
    duration: 0,
    playing: false,
  }),
}));
const still = { isAnimated: false, width: 400, height: 300 };
const loadPhoto = mock(() => Promise.resolve(still));
mock.module("expo-image", () => ({
  Image: Object.assign(
    ({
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
    { loadAsync: loadPhoto }
  ),
}));
mock.module("expo-linear-gradient", () => ({ LinearGradient: wrap }));
mock.module("expo-router", () => ({ useIsFocused: () => true }));
mock.module("expo-video", () => ({
  VideoView: () => <span data-video-view="true" />,
  useVideoPlayer: (source: unknown) => {
    playerSources.push(source);
    return playerInstance;
  },
}));
mock.module("lucide-react-native", () => ({
  Maximize2: icon,
  Pause: icon,
  Play: icon,
  Volume2: icon,
  VolumeX: icon,
}));
mock.module("react-native", () => ({
  Animated: {
    Value: class {
      value = 1;
      interpolate() {
        return this.value;
      }
      setValue(next: number) {
        this.value = next;
      }
    },
    View: wrap,
    loop: () => ({ start: () => {}, stop: () => {} }),
    timing: () => ({ start: () => {}, stop: () => {} }),
  },
  AppState: {
    addEventListener: () => ({ remove: () => {} }),
    currentState: "active",
  },
  Easing: {
    bezier: () => (t: number) => t,
    linear: (t: number) => t,
  },
  Platform: { OS: "android", Version: 36 },
  Pressable: ({
    children,
  }: {
    children?: ReactNode | ((s: { pressed: boolean }) => ReactNode);
  }) =>
    typeof children === "function" ? children({ pressed: false }) : children,
  StyleSheet: {
    absoluteFill: {},
    create: (styles: Record<string, unknown>) => styles,
    hairlineWidth: 1,
  },
  Text: wrap,
  View: wrap,
  useWindowDimensions: () => ({ height: 840, width: 390, scale: 3 }),
}));
mock.module("react-native-reanimated", () => ({
  useReducedMotion: () => false,
}));
mock.module("@/assets/images/error.png", () => ({ default: "error" }));
mock.module("@/assets/images/nomedia.png", () => ({ default: "no-media" }));
mock.module("@/assets/images/nosearch.png", () => ({ default: "nosearch" }));
mock.module("@/components/surface/gradient-3d", () => ({ Gradient3D: wrap }));
mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: { getCookie: () => "" },
}));
mock.module("@/features/network/state/use-network-playback", () => ({
  useNetworkPlayback: mock(),
}));
mock.module("@/theme", () => ({
  APPLE_PANEL_SHADOWS: "",
  APPLE_PANEL_SHADOWS_DARK: "",
  LOGIN_BUTTON_PRESSED_SHADOWS: "",
  LOGIN_BUTTON_PRESSED_SHADOWS_LIGHT: "",
  LOGIN_BUTTON_SHADOWS: "",
  LOGIN_BUTTON_SHADOWS_LIGHT: "",
  useAppTheme: () => ({
    isDark: false,
    theme: {
      cardBg: "#fff",
      cardBorder: "#ccc",
      dividerLine: "#eee",
      dividerText: "#666",
      inputText: "#111",
    },
  }),
}));
mock.module("./ai-generated-badge", () => ({ AiGeneratedBadge: () => null }));
mock.module("./concealed-media-cover", () => ({
  ConcealedMediaCover: () => null,
}));
mock.module("./media-hold", () => ({
  MediaHold: wrap,
  MediaPostContext: { Provider: wrap },
}));

const { FeedMediaScope, MediaGallery, VideoTile } =
  await import("./post-media");
const apiBase = "https://asm.example";
const feedKey = "feed-video-test";

test("VideoTile mounts no native player off-screen or while preview is open, and releases it on leave", async () => {
  playerSources.length = 0;
  renderedImages.length = 0;
  setFeedMediaActive(feedKey, true);
  setVisiblePostIds(new Set());
  setAutoplayPostId(null);
  useMediaPreviewStore.getState().close();
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() =>
      root.render(
        <FeedMediaScope.Provider value={feedKey}>
          <VideoTile
            apiBase={apiBase}
            autoPlayEnabled
            media={{
              id: "/api/protocols/mastodon/attachment?id=99",
              type: "VIDEO",
            }}
            postId="post-1"
          />
        </FeedMediaScope.Provider>
      )
    );
    expect(playerSources).toHaveLength(0);
    expect(renderedImages.at(-1)?.cachePolicy).toBe("none");

    await act(() => {
      setVisiblePostIds(new Set(["post-1"]));
      setAutoplayPostId("post-1");
    });
    expect(playerSources).toHaveLength(1);
    expect(host.querySelector("[data-video-view]")).not.toBeNull();

    // Opening the hold preview immediately unmounts the feed player.
    await act(() => {
      useMediaPreviewStore.getState().open({
        bounds: { height: 100, width: 100, x: 0, y: 0 },
        media: { id: "post-1", type: "VIDEO" },
        post: {
          id: "post-1",
          createdAt: "2027-01-01T00:00:00Z",
          userId: "author",
        },
      });
    });
    expect(host.querySelector("[data-video-view]")).toBeNull();

    await act(() => {
      useMediaPreviewStore.getState().close();
    });
    expect(host.querySelector("[data-video-view]")).not.toBeNull();
    expect(playerSources).toHaveLength(2);

    await act(() => {
      setVisiblePostIds(new Set());
      setAutoplayPostId(null);
    });
    expect(host.querySelector("[data-video-view]")).toBeNull();
  } finally {
    await act(() => root.unmount());
    setFeedMediaActive(feedKey, false);
    setVisiblePostIds(new Set());
    setAutoplayPostId(null);
    useMediaPreviewStore.getState().close();
  }
});

test("VideoTile avoids passing remote stream URLs without thumbnails to expo-image", async () => {
  renderedImages.length = 0;
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() =>
      root.render(
        <VideoTile
          apiBase={apiBase}
          media={{ id: "https://example.org/video.mp4", type: "VIDEO" }}
          postId="post-remote"
        />
      )
    );
    expect(renderedImages.at(-1)?.source).toBe("no-media");
    expect(renderedImages.at(-1)?.cachePolicy).toBe("none");
  } finally {
    await act(() => root.unmount());
  }
});

test("GridImage retries the original remote URL when a thumbnail fails", async () => {
  renderedImages.length = 0;
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() =>
      root.render(
        <MediaGallery
          apiBase={apiBase}
          attachments={[
            {
              id: "https://cdn.example.org/original-1.jpg",
              thumbnailKey: "https://cdn.example.org/thumb-1.jpg",
              type: "IMAGE",
            },
            {
              id: "https://cdn.example.org/original-2.jpg",
              type: "IMAGE",
            },
          ]}
          postId="post-grid"
        />
      )
    );
    const first = renderedImages.find(
      (image) =>
        typeof image.source === "object" &&
        image.source !== null &&
        "uri" in image.source &&
        image.source.uri === "https://cdn.example.org/thumb-1.jpg"
    );
    expect(first).toBeDefined();
    await act(() => first?.onError?.());
    const retried = renderedImages.find(
      (image) =>
        typeof image.source === "object" &&
        image.source !== null &&
        "uri" in image.source &&
        image.source.uri === "https://cdn.example.org/original-1.jpg"
    );
    expect(retried).toBeDefined();
  } finally {
    await act(() => root.unmount());
  }
});

test("a pending still transfers its decoded image only to the matching feed", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const media = {
    id: "https://cdn.example.org/arrival.jpg",
    type: "IMAGE",
    width: 400,
    height: 300,
  };
  const show = (scope: string) =>
    act(async () => {
      root.render(
        <FeedMediaScope.Provider key={scope} value={scope}>
          <MediaGallery
            apiBase={apiBase}
            attachments={[{ ...media }]}
            postId="new"
          />
        </FeedMediaScope.Provider>
      );
      await Promise.resolve();
    });
  try {
    await show("pending:home");
    expect(renderedImages.at(-1)?.source).toBe(still);
    await show("home");
    expect(renderedImages.at(-1)?.source).toBe(still);
    expect(host.querySelector("[data-direct]")).not.toBeNull();
    await show("another-account");
    expect(host.querySelector("[data-direct]")).toBeNull();
    expect(renderedImages.at(-1)?.source).not.toBe(still);
    expect(loadPhoto).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
  }
});
