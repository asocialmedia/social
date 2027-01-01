import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

import type { MediaPreviewRequest } from "../state/media-preview-store";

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
const apiBase = "https://asm.example";

let timingCallbacks: ((finished?: boolean) => void)[] = [];
let playerCalls: {
  bufferOptions?: unknown;
  source: unknown;
}[] = [];
let statusListener: ((event: { status: string }) => void) | undefined;
let firstFrameCallback: (() => void) | undefined;
let lastImages: {
  cachePolicy?: string;
  onError?: () => void;
  source: unknown;
}[] = [];
const playerPause = mock();
const playerPlay = mock();
const playerInstance = {
  bufferOptions: undefined as unknown,
  loop: false,
  muted: false,
  pause: playerPause,
  play: playerPlay,
  status: "idle",
};

mock.module("react-native", () => ({
  AppState: {
    addEventListener: () => ({ remove: () => {} }),
    currentState: "active",
  },
  Modal: wrap,
  Pressable: ({
    accessibilityLabel,
    children,
    onPress,
  }: {
    accessibilityLabel?: string;
    children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
    onPress?: () => void;
  }) => (
    <button aria-label={accessibilityLabel} onClick={onPress} type="button">
      {typeof children === "function" ? children({ pressed: false }) : children}
    </button>
  ),
  ScrollView: wrap,
  Share: { share: () => ({ action: "sharedAction" }) },
  Text: wrap,
  View: wrap,
  useWindowDimensions: () => ({ height: 840, width: 390 }),
}));
mock.module("react-native-gesture-handler", () => ({
  Gesture: {
    Pan: () => ({
      activeOffsetY() {
        return this;
      },
      onFinalize() {
        return this;
      },
      onUpdate() {
        return this;
      },
    }),
  },
  GestureDetector: wrap,
  GestureHandlerRootView: wrap,
}));
mock.module("react-native-reanimated", () => ({
  default: { View: wrap },
  ReduceMotion: { System: "system" },
  useAnimatedStyle: () => ({}),
  useSharedValue: (initial: number) => {
    let value = initial;
    return {
      get: () => value,
      set: (next: number) => {
        value = next;
      },
    };
  },
  withTiming: (
    toValue: number,
    _config: unknown,
    onFinish?: (finished?: boolean) => void
  ) => {
    if (onFinish) {
      timingCallbacks.push(onFinish);
    }
    return toValue;
  },
}));
mock.module("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 24 }),
}));
mock.module("react-native-worklets", () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) =>
    fn(...args),
}));
mock.module("expo", () => ({
  useEventListener: (
    _player: unknown,
    event: string,
    listener: (payload: { status: string }) => void
  ) => {
    if (event === "statusChange") {
      statusListener = listener;
    }
  },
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
    lastImages.push({ cachePolicy, onError, source });
    return <span data-image={JSON.stringify(source)} />;
  },
}));
mock.module("expo-router", () => ({
  useRouter: () => ({ push: mock() }),
}));
mock.module("expo-sharing", () => ({
  isAvailableAsync: () => false,
  shareAsync: () => {},
}));
mock.module("expo-video", () => ({
  VideoView: ({ onFirstFrameRender }: { onFirstFrameRender?: () => void }) => {
    firstFrameCallback = onFirstFrameRender;
    return <span data-video="true" />;
  },
  useVideoPlayer: (
    source: unknown,
    setup?: (player: typeof playerInstance) => void
  ) => {
    setup?.(playerInstance);
    playerCalls.push({ bufferOptions: playerInstance.bufferOptions, source });
    return playerInstance;
  },
}));
mock.module("lucide-react-native", () => ({
  ArrowBigDown: icon,
  ArrowBigUp: icon,
  Bookmark: icon,
  CornerDownRight: icon,
  Download: icon,
  Maximize2: icon,
  MessageSquare: icon,
  Share2: icon,
}));
mock.module("@/assets/images/nomedia.png", () => ({ default: "no-media" }));
mock.module("@/components/feedback/toast", () => ({
  Toaster: () => null,
  toast: mock(),
}));
mock.module("@/components/surface/gradient-3d", () => ({ Gradient3D: wrap }));
mock.module("@/components/surface/recipes", () => ({
  BOOKMARK_ACTIVE_SHADOWS: "",
  BOOKMARK_GRADIENT: [],
  ORANGE_GRADIENT: [],
  PURPLE_GRADIENT: [],
  VOTE_DOWN_SHADOWS: "",
  VOTE_DOWN_SHADOWS_DARK: "",
  VOTE_UP_SHADOWS: "",
  VOTE_UP_SHADOWS_DARK: "",
  panel3d: () => ({ border: "", shadows: "" }),
}));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user: { id: "viewer-1" } }),
}));
mock.module("@/features/composer/state/composer-store", () => ({
  replyTargetFromPost: () => ({}),
  useComposerStore: { getState: () => ({ open: mock() }) },
}));
mock.module("@/lib/interaction/haptics", () => ({ haptic: mock() }));
mock.module("@/lib/lifecycle/mobile-performance", () => ({
  mobileMark: mock(),
}));
mock.module("@/lib/network/api-env", () => ({ getApiBaseUrl: () => apiBase }));
mock.module("@/theme", () => ({
  useAppTheme: () => ({
    isDark: false,
    theme: { cardBg: "#fff", dividerText: "#666", inputText: "#111" },
  }),
}));
mock.module("../lib/save-media", () => ({
  downloadMedia: mock(),
  saveMedia: mock(),
}));
mock.module("../state/use-external-feedback", () => ({
  useExternalFeedback: () => mock(),
}));
mock.module("../state/use-external-interactions", () => ({
  useExternalInteractions: () => ({
    mutate: () => true,
    state: { amplifications: 0, amplified: false, bookmarked: false },
  }),
}));
mock.module("../state/use-post-engagement", () => ({
  usePostEngagement: () => ({
    engagement: { aura: 0, isBookmarkedByUser: false, userVote: 0 },
    toggleBookmark: () => {},
    vote: () => null,
  }),
}));
mock.module("@shopify/flash-list", () => ({
  useRecyclingState: useState,
}));

const { MediaPreview } = await import("./media-preview");
const { useMediaPreviewStore } = await import("../state/media-preview-store");

function reset() {
  timingCallbacks = [];
  playerCalls = [];
  statusListener = undefined;
  firstFrameCallback = undefined;
  lastImages = [];
  playerPlay.mockClear();
  playerPause.mockClear();
  playerInstance.bufferOptions = undefined;
  useMediaPreviewStore.getState().close();
}

const remoteVideoRequest: MediaPreviewRequest = {
  bounds: { height: 200, width: 300, x: 10, y: 100 },
  media: {
    hasHls: true,
    id: "https://video.bsky.app/playlist.m3u8",
    thumbnailKey: "https://video.bsky.app/thumb.jpg",
    type: "VIDEO",
  },
  post: {
    id: "post-video",
    createdAt: "2027-01-01T00:00:00Z",
    userId: "author",
  },
};

test("remote video preview keeps a single poster until first frame and configures buffer options", async () => {
  reset();
  const host = document.createElement("div");
  const root = createRoot(host);
  useMediaPreviewStore.getState().open(remoteVideoRequest);
  try {
    await act(() => root.render(<MediaPreview request={remoteVideoRequest} />));
    expect(playerCalls).toHaveLength(0);
    expect(host.querySelectorAll("[data-image]")).toHaveLength(1);
    expect(lastImages.at(-1)?.source).toEqual({
      uri: "https://video.bsky.app/thumb.jpg",
    });

    const openDone = timingCallbacks.shift();
    await act(() => openDone?.(true));
    expect(playerCalls).toHaveLength(1);
    expect(playerCalls[0]?.bufferOptions).toEqual({
      maxBufferBytes: 8 * 1024 * 1024,
      minBufferForPlayback: 1.5,
      preferredForwardBufferDuration: 8,
    });
    expect(host.querySelector("[data-video]")).not.toBeNull();
    // Single poster remains mounted until the first rendered video frame arrives.
    expect(host.querySelectorAll("[data-image]")).toHaveLength(1);

    await act(() => firstFrameCallback?.());
    expect(host.querySelectorAll("[data-image]")).toHaveLength(0);
  } finally {
    await act(() => root.unmount());
  }
});

test("dismissing before the open animation completes never mounts a video decoder", async () => {
  reset();
  const host = document.createElement("div");
  const root = createRoot(host);
  useMediaPreviewStore.getState().open(remoteVideoRequest);
  try {
    await act(() => root.render(<MediaPreview request={remoteVideoRequest} />));
    const openDone = timingCallbacks.shift();
    const closeButton = host.querySelector<HTMLButtonElement>(
      '[aria-label="Close media preview"]'
    );
    await act(() => closeButton?.click());
    await act(() => openDone?.(true));
    expect(playerCalls).toHaveLength(0);
    expect(host.querySelector("[data-video]")).toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});

test("native video preview falls back to compatible source on error", async () => {
  reset();
  const host = document.createElement("div");
  const root = createRoot(host);
  const request: MediaPreviewRequest = {
    bounds: { height: 200, width: 300, x: 10, y: 100 },
    media: {
      hasHls: true,
      id: "native_clip_1",
      mimeType: "video/mp4",
      type: "VIDEO",
    },
    post: {
      id: "post-native",
      createdAt: "2027-01-01T00:00:00Z",
      userId: "author",
    },
  };
  useMediaPreviewStore.getState().open(request);
  try {
    await act(() => root.render(<MediaPreview request={request} />));
    await act(() => timingCallbacks.shift()?.(true));
    expect(playerCalls[0]?.source).toEqual({
      contentType: "hls",
      uri: `${apiBase}/api/media/native_clip_1/v/hls/master.m3u8?d=4`,
    });
    await act(() => statusListener?.({ status: "error" }));
    expect(playerCalls.at(-1)?.source).toBe(
      `${apiBase}/api/media/native_clip_1/v/mp4-h264?d=4`
    );
  } finally {
    await act(() => root.unmount());
  }
});

test("missing remote video poster and failed GIF preview avoid stream decode and disk caching", async () => {
  reset();
  const host = document.createElement("div");
  const root = createRoot(host);
  const noPosterRequest: MediaPreviewRequest = {
    bounds: { height: 200, width: 300, x: 10, y: 100 },
    media: {
      hasHls: true,
      id: "https://video.bsky.app/no-poster.m3u8",
      type: "VIDEO",
    },
    post: {
      id: "post-no-poster",
      createdAt: "2027-01-01T00:00:00Z",
      userId: "author",
    },
  };
  try {
    await act(() => root.render(<MediaPreview request={noPosterRequest} />));
    expect(lastImages.at(-1)?.source).toBe("no-media");
    expect(lastImages.at(-1)?.cachePolicy).toBe("none");

    lastImages = [];
    const gifRequest: MediaPreviewRequest = {
      bounds: { height: 200, width: 300, x: 10, y: 100 },
      media: {
        id: "gif_1",
        mimeType: "image/gif",
        type: "IMAGE",
      },
      post: {
        id: "post-gif",
        createdAt: "2027-01-01T00:00:00Z",
        userId: "author",
      },
    };
    await act(() =>
      root.render(<MediaPreview key="gif" request={gifRequest} />)
    );
    expect(lastImages.at(-1)?.cachePolicy).toBe("memory");
    await act(() => lastImages.at(-1)?.onError?.());
    expect(lastImages.at(-1)?.source).toBe("no-media");
    expect(lastImages.at(-1)?.cachePolicy).toBe("none");
  } finally {
    await act(() => root.unmount());
  }
});
