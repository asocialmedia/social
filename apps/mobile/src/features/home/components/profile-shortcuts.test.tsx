import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const wrap = ({ children }: { children: ReactNode }) => children;
mock.module("react-native", () => ({
  Pressable: wrap,
  View: wrap,
  Text: wrap,
  StyleSheet: { create: Object },
}));
mock.module("expo-image", () => ({
  Image: ({
    source,
  }: {
    source: { uri: string; cacheKey: string; headers: { cookie: string } };
  }) =>
    source.headers.cookie === "session_token=test"
      ? source.cacheKey
      : "missing credentials",
}));
mock.module("expo-router", () => ({
  useRouter: () => ({}),
  usePathname: () => "/",
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://asm.test",
}));
mock.module("@/theme", () => ({ useAppTheme: () => ({ theme: {} }) }));
mock.module("@/features/auth/lib/auth-client", () => ({ authClient: {} }));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user: { id: "me" } }),
}));
mock.module("@/components/avatar/user-avatar", () => ({
  UserAvatar: ({ url }: { url: string }) => url,
}));
mock.module("@/components/surface/gradient-3d", () => ({ Gradient3D: wrap }));
mock.module("@/features/communities/components/community-avatar", () => ({
  CommunityAvatar: wrap,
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
const rows = [row, { ...row, mineUserId: "other", displayName: "Private" }];
mock.module("@/features/messages/state/use-messages-data", () => ({
  useConversationList: () => ({
    rows,
    mediaAuth: { userId: "me", cookie: "session_token=test" },
  }),
}));
const { RecentChats } = await import("./profile-shortcuts");

const render = () => renderToStaticMarkup(<RecentChats onClose={mock()} />);

test("sidebar follows the viewer's current list and uses authenticated den photos outside Messages", () => {
  const photo = render();
  expect(photo).toContain(
    "asm-message:me:https://asm.test/api/media/photo/v/sm-webp.webp"
  );
  expect(photo).toContain("Friends2");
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
