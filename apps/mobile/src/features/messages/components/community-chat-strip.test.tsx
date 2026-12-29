import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

function Container({
  children,
  accessibilityLabel,
}: {
  children: ReactNode;
  accessibilityLabel?: string;
}) {
  return <div aria-label={accessibilityLabel}>{children}</div>;
}

let viewer: string | undefined = "nova";
const joined = mock(
  (
    _id?: string
  ): {
    data?: { id: string; name: string; slug: string }[];
    error?: string;
  } => ({ data: [] })
);
mock.module("react-native", () => ({
  View: Container,
  Text: Container,
  Pressable: Container,
  ScrollView: Container,
  StyleSheet: { create: (style: object) => style },
  useWindowDimensions: () => ({ width: 380, height: 800 }),
}));
mock.module("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
mock.module("expo-router", () => ({ useRouter: () => ({}) }));
mock.module("lucide-react-native", () => ({
  Users: () => null,
  RotateCw: () => null,
  MessageCircle: () => null,
}));
mock.module("@/theme", () => ({ useAppTheme: () => ({ theme: {} }) }));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user: viewer ? { id: viewer } : null }),
}));
mock.module("@/features/communities/state/use-joined-communities", () => ({
  useJoinedCommunities: joined,
}));
mock.module("@/features/communities/lib/community-chat-features", () => ({
  communityChatUiEnabled: false,
}));
mock.module("@/features/messages/state/use-messages-foreground", () => ({
  useMessagesForeground: () => true,
}));
mock.module("@/features/messages/lib/client", () => ({
  fetchCommunityChatInbox: mock(),
}));
mock.module("@/features/auth/lib/auth-client", () => ({ authClient: {} }));
mock.module("@/lib/network/api-env", () => ({ getApiBaseUrl: () => "" }));
mock.module("@/features/communities/components/community-avatar", () => ({
  CommunityAvatar: () => null,
}));
mock.module("@/features/home/components/profile-utils", () => ({
  resolveProfileImageUrl: () => null,
}));
mock.module("expo-image", () => ({ Image: () => null }));
mock.module("@/features/settings/components/settings-ui", () => ({
  SettingsButton: () => null,
}));
mock.module("@/components/surface/motion-modal", () => ({
  MotionModal: () => null,
}));

const { CommunityChatStrip } = await import("./community-chat-strip");

test("joined shortcuts remain visible without chat and do not invent unread activity", () => {
  joined.mockReturnValueOnce({
    data: [{ id: "1", name: "Dogs", slug: "dogs" }],
  });
  const html = renderToStaticMarkup(<CommunityChatStrip />);
  expect(joined).toHaveBeenLastCalledWith("nova");
  expect(html).toContain("Joined communities");
  expect(html).toContain("Dogs");
  expect(html).not.toContain("unread messages");
});

test("the directory distinguishes initial load, retry and no memberships", () => {
  joined
    .mockReturnValueOnce({})
    .mockReturnValueOnce({ error: "offline" })
    .mockReturnValueOnce({ data: [] });
  expect(renderToStaticMarkup(<CommunityChatStrip />)).toContain(
    "Loading your communities"
  );
  expect(renderToStaticMarkup(<CommunityChatStrip />)).toContain("Retry");
  expect(renderToStaticMarkup(<CommunityChatStrip />)).toContain(
    "Browse communities"
  );
});

test("signed-out viewers have no community shortcuts", () => {
  viewer = undefined;
  try {
    expect(renderToStaticMarkup(<CommunityChatStrip />)).toBe("");
    expect(joined).toHaveBeenLastCalledWith(undefined);
  } finally {
    viewer = "nova";
  }
});
