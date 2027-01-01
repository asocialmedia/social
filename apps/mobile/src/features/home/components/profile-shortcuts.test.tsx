import { afterAll, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

import { SidebarMotionContext } from "@/components/surface/sidebar-motion";
import { chip3d } from "@/features/messages/lib/message-recipes";
import { unreadMessageStore } from "@/features/messages/state/unread-message-store";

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
const view = mock(wrap);
const renderText = mock(
  ({ children }: { children: ReactNode; accessibilityLabel?: string }) =>
    children
);
mock.module("react-native", () => ({
  Pressable: wrap,
  View: view,
  Text: renderText,
  StyleSheet: { create: Object },
}));
const photoRender = mock(
  ({
    source,
  }: {
    source: { uri: string; cacheKey: string; headers: { cookie: string } };
  }) =>
    source.headers.cookie === "session_token=test"
      ? source.cacheKey
      : "missing credentials"
);
mock.module("expo-image", () => ({ Image: photoRender }));
mock.module("expo-router", () => ({
  useIsFocused: () => true,
  useRouter: () => ({}),
  usePathname: () => "/",
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://asm.test",
}));
mock.module("@/theme", () => ({ useAppTheme: () => ({ theme: {} }) }));
mock.module("@/features/auth/lib/auth-client", () => ({ authClient: {} }));
let viewer = "me";
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user: viewer ? { id: viewer } : null }),
}));
const peerRender = mock(({ url }: { url: string }) => url);
mock.module("@/components/avatar/user-avatar", () => ({
  UserAvatar: peerRender,
}));
mock.module("@/components/surface/gradient-3d", () => ({
  Gradient3D: wrap,
}));
const communityRender = mock(() => null);
let joined: { id: string; slug: string }[] | undefined;
mock.module("@/features/communities/state/use-joined-communities", () => ({
  useJoinedCommunities: () => ({ data: joined }),
}));
mock.module("@/features/communities/components/community-avatar", () => ({
  CommunityAvatar: communityRender,
}));
mock.module("./mobile-bottom-nav", () => ({
  NAV_ACTIVE_DARK: {},
  NAV_ACTIVE_LIGHT: {},
}));
mock.module("@/features/messages/state/message-identity", () => ({
  useMessagesIdentity: () => ({ userId: null, mediaCookie: null }),
}));
const den = {
  id: "den",
  type: "DEN",
  avatarMediaId: "photo",
  members: ["one", "two"].map((userId) => ({
    userId,
    user: { avatarUrl: `face-${userId}` },
  })),
};
const row = {
  mineUserId: "me",
  displayName: "Friends",
  conversation: den,
  unreadCount: 2,
};
const otherChat = { ...row, mineUserId: "other", displayName: "Private" };
const direct = {
  ...row,
  displayName: "Kai",
  avatarUrl: "kai.png",
  conversation: { ...den, id: "dm", type: "DM" },
};
let rows = [row, otherChat];
mock.module("@/features/messages/state/use-messages-data", () => ({
  useConversationList: () => ({
    rows,
    mediaAuth: { userId: "me", cookie: "session_token=test" },
  }),
}));
const { RecentChats, JoinedCommunities, MessagesBadge } =
  await import("./profile-shortcuts");

const render = () => renderToStaticMarkup(<RecentChats onClose={mock()} />);

test("Messages shows the live inbox total even for chats outside the shortcuts", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const draw = (moving: boolean) =>
    act(() =>
      root.render(
        <SidebarMotionContext.Provider value={moving}>
          <MessagesBadge />
        </SidebarMotionContext.Provider>
      )
    );
  let count = 1;
  unreadMessageStore.configure(viewer, () => Promise.resolve(count));
  try {
    await draw(false);
    expect(host.textContent).toBe("");
    await act(() => unreadMessageStore.refresh());
    expect(host.textContent).toBe("1");
    expect(renderText.mock.lastCall?.[0].accessibilityLabel).toBe(
      "1 unread message"
    );
    await draw(true);
    count = 124;
    await act(() => unreadMessageStore.refresh());
    expect(host.textContent).toBe("1");
    await draw(false);
    expect(host.textContent).toBe("99+");
    expect(renderText.mock.lastCall?.[0].accessibilityLabel).toBe(
      "124 unread messages"
    );
    viewer = "other";
    await draw(true);
    expect(host.textContent).toBe("");
    viewer = "me";
    await draw(false);
    count = 0;
    await act(() => unreadMessageStore.refresh());
    expect(host.textContent).toBe("");
  } finally {
    await act(() => root.unmount());
    unreadMessageStore.configure(null);
    viewer = "me";
  }
});

test("sidebar follows the viewer's current list and uses authenticated den photos outside Messages", () => {
  view.mockClear();
  const photo = render();
  expect(photo).toContain(
    "asm-message:me:https://asm.test/api/media/photo/v/sm-webp.webp"
  );
  expect(photo).toContain("Friends2");
  const chip = chip3d(false);
  expect(view.mock.lastCall?.[0]).toMatchObject({
    style: [
      expect.objectContaining({
        minWidth: 20,
        minHeight: 20,
        paddingHorizontal: 4,
        borderWidth: 1,
      }),
      {
        backgroundColor: chip.background,
        borderColor: chip.border,
        boxShadow: chip.shadows,
      },
    ],
  });
  expect(renderText.mock.lastCall?.[0]).toMatchObject({
    accessibilityLabel: "2 unread messages",
    style: expect.arrayContaining([
      expect.objectContaining({ fontSize: 10, fontVariant: ["tabular-nums"] }),
    ]),
  });
  expect(photo).not.toContain("Private");
  rows[0] = {
    ...row,
    unreadCount: 0,
    conversation: { ...den, avatarMediaId: "" },
  };
  const fallback = render();
  expect(fallback).toContain("face-one");
  expect(fallback).toContain("face-two");
  expect(fallback).not.toContain("Friends2");
});

test("shortcut refreshes keep mounted avatars and settle only the latest rows for the same viewer", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const close = mock();
  const draw = (moving: boolean) =>
    act(() =>
      root.render(
        <SidebarMotionContext.Provider value={moving}>
          <RecentChats onClose={close} />
          <JoinedCommunities onClose={close} />
        </SidebarMotionContext.Provider>
      )
    );
  try {
    rows = [row, direct, otherChat];
    joined = [{ id: "one", slug: "design" }];
    await draw(false);
    const initial = host.textContent;
    expect(initial).toContain("Friends2");
    expect(initial).toContain("Kai2");
    expect(initial).toContain("a/design");
    expect(initial).not.toContain("Private");
    peerRender.mockClear();
    photoRender.mockClear();
    communityRender.mockClear();

    await draw(true);
    rows = [direct];
    joined = [];
    await draw(true);
    expect(host.textContent).toBe(initial);
    rows = [
      { ...row, conversation: structuredClone(den), unreadCount: 8 },
      { ...direct, unreadCount: 124 },
    ];
    joined = [{ id: "one", slug: "design" }];
    await draw(true);
    expect(host.textContent).toBe(initial);
    await draw(false);
    expect(host.textContent).toContain("Friends8");
    expect(host.textContent).toContain("Kai99+");
    expect(peerRender).not.toHaveBeenCalled();
    expect(photoRender).not.toHaveBeenCalled();
    expect(communityRender).not.toHaveBeenCalled();

    joined = undefined;
    await draw(false);
    expect(host.textContent).toContain("a/design");
    joined = [];
    rows = [{ ...row, conversation: { ...den, avatarMediaId: "new-photo" } }];
    await draw(false);
    expect(host.textContent).not.toContain("a/design");
    expect(host.textContent).toContain("/new-photo/");
    expect(photoRender).toHaveBeenCalledTimes(1);

    joined = [{ id: "two", slug: "science" }];
    await draw(false);
    expect(host.textContent).toContain("a/science");
    viewer = "other";
    joined = undefined;
    rows = [row, otherChat];
    await draw(true);
    expect(host.textContent).not.toContain("a/science");
    expect(host.textContent).not.toContain("Friends");
    expect(host.textContent).toContain("Private");
    viewer = "";
    await draw(true);
    expect(host.textContent).toBe("");
  } finally {
    await act(() => root.unmount());
    viewer = "me";
    joined = undefined;
    rows = [row, otherChat];
  }
});
