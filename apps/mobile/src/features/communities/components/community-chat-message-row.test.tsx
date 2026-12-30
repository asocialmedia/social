import { expect, mock, test } from "bun:test";

import type { CommunityChatMessage } from "@asm/messages";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { chatDayLabel } from "../lib/community-chat-groups";

const actions = new Map<string, () => void>();
const menuSizes: { width?: number; height?: number; right?: number }[] = [];
function Surface({
  style,
  accessibilityLabel,
  accessibilityRole,
  accessibilityState,
  children,
  disabled,
  onPress,
}: {
  style?: { width?: number; height?: number; right?: number };
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { selected?: boolean };
  children?: ReactNode;
  disabled?: boolean;
  onPress?: () => void;
}) {
  if (accessibilityLabel?.startsWith("Message actions for") && style) {
    expect(style).not.toHaveProperty("boxShadow");
    expect(style).not.toHaveProperty("backgroundColor");
    menuSizes.push({
      width: style.width,
      height: style.height,
      right: style.right,
    });
  }
  if (onPress && !disabled) {
    actions.set(accessibilityLabel ?? accessibilityRole ?? "", onPress);
  }
  return <span aria-selected={accessibilityState?.selected}>{children}</span>;
}

mock.module("react-native", () => ({
  View: Surface,
  Text: Surface,
  Pressable: Surface,
  StyleSheet: { absoluteFill: {}, create: (styles: object) => styles },
}));
mock.module("expo-image", () => ({ Image: Surface }));
mock.module("lucide-react-native", () => ({
  MoreHorizontal: () => <span>Actions</span>,
  MessageCircle: Surface,
  Pin: Surface,
  Reply: Surface,
}));
mock.module("@/components/avatar/user-avatar", () => ({
  UserAvatar: () => <span>Avatar</span>,
}));
mock.module("@/components/surface/gradient-3d", () => ({
  Gradient3D: Surface,
}));
mock.module("@/features/home/components/user-badge", () => ({
  UserBadge: () => null,
}));
mock.module("@/features/messages/components/message-link-embed", () => ({
  ChatMessageBody: ({ content }: { content: string }) => <span>{content}</span>,
}));
mock.module("@/features/messages/components/savable-sticker", () => ({
  SavableSticker: Surface,
}));
mock.module("@/theme", () => ({ useAppTheme: () => ({ isDark: false }) }));

const { default: MessageRow } = await import("./community-chat-message-row");
const message: CommunityChatMessage = {
  changeSequence: "1",
  createdAt: "2026-12-15T18:19:00",
  deletedAt: null,
  editedAt: "2026-12-15T18:20:00",
  id: "message",
  payload: { type: "text", content: "Welcome" },
  pinned: true,
  reactions: [{ count: 2, emoji: "👏", reacted: true }],
  replyTo: { id: "first", senderName: "Rae", content: "Hello", deleted: false },
  replyToId: "first",
  revision: 1,
  roomId: "chat",
  sender: { id: "u", avatarUrl: null, username: "ada", displayName: "Ada" },
  senderId: "u",
  sequence: "2",
};
const props = {
  accent: "#f66b15",
  active: false,
  apiBase: "https://example.org",
  canReact: true,
  community: null,
  grouped: false,
  message,
  onJump: mock(),
  onOpenActions: mock(),
  onOpenThread: mock(),
  onReact: mock(),
  startsDay: true,
  wide: false,
};

test("community message separates the day, sender metadata, reply, reactions and named thread", () => {
  actions.clear();
  const html = renderToStaticMarkup(
    <MessageRow
      {...props}
      thread={{ id: "thread", name: "Introductions", nextSequence: "3" }}
    />
  );
  const day = chatDayLabel(message.createdAt);
  expect(html).toContain(day);
  expect(html.indexOf(day)).toBeLessThan(html.indexOf("Avatar"));
  expect(html).toContain("Ada");
  expect(html).not.toContain("@ada");
  expect(html).toMatch(
    /edited.*Rae.*Hello.*Pinned message.*Welcome.*👏.*Introductions · 3 replies/u
  );
  expect(html).toContain('aria-selected="true"');
  actions.get("Jump to message from Rae")?.();
  actions.get("👏, 2 reactions")?.();
  actions.get("link")?.();
  expect(props.onJump).toHaveBeenCalledWith("first");
  expect(props.onReact).toHaveBeenCalledWith(message, "👏");
  expect(props.onOpenThread).toHaveBeenCalledWith("thread");
});

test("a thread with one reply uses the singular label", () => {
  const html = renderToStaticMarkup(
    <MessageRow
      {...props}
      thread={{ id: "thread", name: "Introductions", nextSequence: "1" }}
    />
  );
  expect(html).toContain("Introductions · 1 reply");
});

test("grouped messages keep a menu without repeating the date and avatar", () => {
  actions.clear();
  const html = renderToStaticMarkup(
    <MessageRow {...props} grouped startsDay={false} canReact={false} />
  );
  expect(html).not.toContain(chatDayLabel(message.createdAt));
  expect(html).not.toMatch(/Avatar|Ada|replies/u);
  expect(html).toContain("Actions");
  expect(actions.has("👏, 2 reactions")).toBe(false);
  const menu = [...actions.keys()].find((label) =>
    label.startsWith("Message actions for Ada")
  );
  actions.get(menu ?? "")?.();
  expect(props.onOpenActions).toHaveBeenCalledWith(message);
});

test("wide headers include the handle and deleted rows omit the menu", () => {
  const html = renderToStaticMarkup(
    <MessageRow
      {...props}
      wide
      message={{
        ...message,
        deletedAt: message.createdAt,
        payload: null,
        editedAt: null,
        reactions: [],
        replyTo: null,
        pinned: false,
      }}
    />
  );
  expect(html).toContain("@ada");
  expect(html).toContain("This message was deleted.");
  expect(html).not.toContain("Actions");
});

test("message menus share one invisible tap target size and right edge", () => {
  menuSizes.length = 0;
  renderToStaticMarkup(
    <>
      <MessageRow {...props} />
      <MessageRow {...props} grouped startsDay={false} />
    </>
  );
  expect(menuSizes).toEqual([
    { width: 40, height: 40, right: 0 },
    { width: 40, height: 40, right: 0 },
  ]);
});
