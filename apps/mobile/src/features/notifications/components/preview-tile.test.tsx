import { afterAll, expect, mock, test } from "bun:test";

import { groupNotifications } from "@asm/notifications/shared";
import { Window } from "happy-dom";
import { act, useEffect } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

import type {
  GroupedNotificationItem,
  NotificationsPage,
} from "../lib/notifications-api";
import type { NotificationMediaAuth } from "./preview-tile";

const dom = new Window();
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  window: dom,
})) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, value });
}
afterAll(async () => {
  await dom.happyDOM.close();
  for (const [key, descriptor] of original) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

interface ImageProps {
  source: { cacheKey: string; headers: Record<string, string>; uri: string };
  recyclingKey: string;
  onError: () => void;
}

const image = mock((props: ImageProps) => props.source.uri);
function lastRequest() {
  const call = image.mock.calls.at(-1);
  if (!call) {
    throw new Error("No preview request");
  }
  return call[0];
}
const wrap = ({ children }: { children: ReactNode }) => children;
mock.module("expo-image", () => ({ Image: image }));
const renderedRows: string[] = [];
interface ListProps {
  data: GroupedNotificationItem[];
  renderItem: (info: {
    item: GroupedNotificationItem;
    index: number;
  }) => ReactNode;
}
mock.module("react-native", () => ({
  Platform: { OS: "android" },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  PanResponder: { create: () => ({ panHandlers: {} }) },
  Pressable: wrap,
  FlatList: ({ data, renderItem }: ListProps) =>
    data.map((item, index) => {
      renderedRows.push(item.id);
      return <div key={item.id}>{renderItem({ item, index })}</div>;
    }),
  StyleSheet: { create: Object },
  View: wrap,
  Text: wrap,
  useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
}));
const empty = () => null;
mock.module("lucide-react-native", () => ({
  Play: empty,
  Bell: empty,
  ArrowLeft: empty,
  Search: empty,
  LockKeyhole: empty,
}));
mock.module("@/theme", () => ({
  useAppTheme: () => ({ theme: {} }),
  AVATAR_RING_SHADOWS: "",
  AVATAR_RING_SHADOWS_DARK: "",
}));
const { PreviewTile } = await import("./preview-tile");

test("a protected thumbnail waits for login, retries after refresh and isolates viewers", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const first = {
    apiBase: "https://asm.test",
    viewerId: "alice",
    cookie: "session_token=initial",
  };
  const render = (
    auth: NotificationMediaAuth | null,
    id = "attachment",
    type: "IMAGE" | "VIDEO" = "IMAGE"
  ) =>
    act(() => {
      root.render(<PreviewTile auth={auth} media={{ id, type, count: 1 }} />);
    });
  try {
    await render(null);
    await render({ ...first, cookie: "" });
    await render(first, "//other.test/image");
    expect(image).not.toHaveBeenCalled();
    await render(first);
    const request = lastRequest();
    expect(request.source.uri).toBe(
      "https://asm.test/api/media/attachment/v/thumb-webp.webp?d=4"
    );
    expect(request.source.headers).toEqual({
      cookie: first.cookie,
      authorization: "Bearer initial",
    });
    expect(request.recyclingKey).toBe(request.source.cacheKey);
    expect(request.recyclingKey).not.toContain("initial");
    await act(request.onError);
    expect(container.textContent).toBe("");
    await render(first);
    expect(container.textContent).toBe("");
    expect(image).toHaveBeenCalledTimes(1);
    await render({ ...first });
    expect(image).toHaveBeenCalledTimes(2);
    expect(container.textContent).toBe(request.source.uri);
    await act(lastRequest().onError);
    await render({ ...first, cookie: "session_token=refreshed" });
    const renewed = lastRequest();
    expect(renewed.source.headers.authorization).toBe("Bearer refreshed");
    expect(renewed.recyclingKey).toBe(request.recyclingKey);
    await render({
      ...first,
      viewerId: "bob",
      cookie: "session_token=another",
    });
    const other = lastRequest();
    expect(other.recyclingKey).not.toBe(request.recyclingKey);
    expect(other.source.headers.authorization).toBe("Bearer another");
    await render(first, "clip", "VIDEO");
    expect(container.textContent).toBe(
      "https://asm.test/api/media/clip?thumb=1"
    );
  } finally {
    await act(() => root.unmount());
  }
});

const slide = {
  duration: () => slide,
  easing: () => slide,
  withInitialValues: () => slide,
};
mock.module("react-native-reanimated", () => ({
  default: { View: wrap },
  Easing: { out: empty, ease: empty },
  FadeInLeft: slide,
  FadeInRight: slide,
}));
mock.module("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0 }),
}));
mock.module("react-native-svg", () => ({ default: wrap, Path: empty }));
mock.module("expo-router", () => ({
  useRouter: () => ({}),
  useFocusEffect: (effect: () => () => void) => useEffect(effect, [effect]),
  Redirect: empty,
}));
mock.module("@/components/feedback/toast", () => ({ toast: empty }));
mock.module("@/components/surface/icon-button-3d", () => ({
  IconButton3D: empty,
}));
mock.module("@/components/surface/gradient-3d", () => ({ Gradient3D: wrap }));
mock.module("@/features/auth/state/install", () => ({
  useInstall: () => ({}),
}));
mock.module("@/features/feed/components/feed-tabs", () => ({
  FeedTabs: empty,
}));
mock.module("@/features/feed/lib/header-visibility", () => ({
  reportFeedScroll: empty,
}));
mock.module("@/features/feed/lib/feed-types", () => ({
  formatRelativeDate: () => "now",
}));
mock.module("@/features/home/components/profile-utils", () => ({
  resolveProfileImageUrl: empty,
}));
mock.module("@/features/home/components/mobile-bottom-nav", () => ({
  MobileBottomNav: empty,
}));
mock.module("@/features/search/state/search-store", () => ({
  useSearchStore: empty,
}));
mock.module("@/lib/lifecycle/telemetry", () => ({ logWarn: empty }));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://asm.test",
}));
mock.module("@/lib/offline/use-reconnect", () => ({ useReconnect: empty }));
let unreadOwner: string | null = null;
const marked: (string | null)[] = [];
mock.module("../state/unread-store", () => ({
  unreadCountStore: {
    get: () => 0,
    subscribe: () => empty,
    start: (viewer: string) => {
      unreadOwner = viewer;
    },
    stop: () => {
      unreadOwner = null;
    },
    markAllRead: () => {
      marked.push(unreadOwner);
      return Promise.resolve(Boolean(unreadOwner));
    },
  },
}));
mock.module("../lib/push", () => ({ registerForPushNotifications: empty }));
mock.module("../lib/push-setup", () => ({
  getPushSetupStatus: empty,
  readPushSetupStatus: empty,
  subscribePushSetupStatus: () => empty,
}));
mock.module("./den-previews", () => ({
  DenPreviews: wrap,
  useDenPreview: empty,
}));
mock.module("./community-request-actions", () => ({
  CommunityRequestActions: empty,
}));
mock.module("./notifications-skeleton", () => ({
  NotificationsSkeleton: empty,
}));
mock.module("./push-setup-card", () => ({ PushSetupCard: empty }));

function inboxPage(viewer: string): NotificationsPage {
  return {
    nextCursor: null,
    notifications: [
      {
        id: `${viewer}-row`,
        recipientId: viewer,
        type: "COMMENT",
        createdAt: "2026-12-30T20:00:00Z",
        read: false,
        count: 1,
        issuerId: "author",
        issuer: {
          id: "author",
          username: "author",
          displayName: "Author",
          avatarUrl: null,
        },
        comment: null,
        commentId: "comment",
        community: null,
        communityId: null,
        post: null,
        postId: "post",
        preview: {
          text: `${viewer} private reply`,
          media: { id: `${viewer}-image`, count: 1, type: "IMAGE" },
        },
      },
    ],
  };
}

test("a late inbox response cannot replace the next viewer's rows or thumbnail credentials", async () => {
  let viewer = "alice";
  let cookie = "session_token=a-page";
  const alice = Promise.withResolvers<NotificationsPage>();
  const bob = Promise.withResolvers<NotificationsPage>();
  const requested: string[] = [];
  mock.module("@/features/auth/state/session", () => ({
    useSessionContext: () => ({ isPending: false, user: { id: viewer } }),
  }));
  mock.module("@/features/auth/lib/auth-client", () => ({
    authClient: { getCookie: () => Promise.resolve(cookie) },
  }));
  mock.module("../lib/notifications-api", () => ({
    groupFetchedNotifications: groupNotifications,
    fetchNotificationsPage: (
      _tab: string,
      _cursor: string | null,
      options: { cookie: string }
    ) => {
      requested.push(options.cookie);
      return options.cookie === "session_token=a-page"
        ? alice.promise
        : bob.promise;
    },
  }));
  const { NotificationsScreen } = await import("./notifications-screen");
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = () =>
    act(async () => {
      root.render(<NotificationsScreen />);
      await Promise.resolve();
    });
  image.mockClear();
  try {
    await render();
    expect(requested).toEqual(["session_token=a-page"]);
    expect(marked).toEqual(["alice"]);
    viewer = "bob";
    cookie = "session_token=b-page";
    await render();
    expect(requested).toEqual(["session_token=a-page", "session_token=b-page"]);
    expect(marked).toEqual(["alice", "bob"]);
    cookie = "session_token=rotated";
    await act(async () => {
      bob.resolve(inboxPage("bob"));
      await bob.promise;
    });
    expect(container.textContent).toContain("bob private reply");
    await act(async () => {
      alice.resolve(inboxPage("alice"));
      await alice.promise;
    });
    expect(container.textContent).toContain("bob private reply");
    expect(new Set(renderedRows)).toEqual(new Set(["bob-row"]));
    const previews = image.mock.calls.filter(([props]) =>
      props.source?.uri?.includes("/api/media/")
    );
    expect(previews.length).toBeGreaterThan(0);
    for (const [props] of previews) {
      expect(props.source.uri).toBe(
        "https://asm.test/api/media/bob-image/v/thumb-webp.webp?d=4"
      );
      expect(props.source.headers).toEqual({
        cookie: "session_token=b-page",
        authorization: "Bearer b-page",
      });
      expect(props.source.cacheKey).toBe(`asm-message:bob:${props.source.uri}`);
      expect(props.recyclingKey).toBe(props.source.cacheKey);
    }
  } finally {
    await act(() => root.unmount());
  }
});
