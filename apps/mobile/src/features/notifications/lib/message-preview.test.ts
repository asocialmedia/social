import { expect, test } from "bun:test";

import type { ConversationListItem } from "@/features/messages/lib/client";
import type { MessageConversationData } from "@/features/messages/lib/types";

import { previewCandidate } from "./message-preview";

function conversation(type?: "DM" | "DEN"): MessageConversationData {
  return {
    createdAt: "2026-01-01",
    id: "room",
    keys: [],
    members: ["owner", "peer"].map((userId) => ({
      conversationId: "room",
      lastReadAt: null,
      user: {
        avatarUrl: null,
        badge: null,
        badges: [],
        communityMemberships: [],
        displayName: userId,
        id: userId,
        messageIdentity: null,
        username: userId,
      },
      userId,
    })),
    name: null,
    pairKey: null,
    type,
    updatedAt: "2026-01-01",
  };
}

test("only the intended reader can preview the exact unread message", () => {
  const message = {
    id: "msg",
    senderId: "peer",
    createdAt: "2026-01-01",
    deletedAt: null,
    iv: "iv",
    ratchetIndex: 1,
    ciphertext: "encrypted",
  };
  const row: ConversationListItem = {
    conversation: conversation("DM"),
    unreadCount: 1,
    isNew: false,
    lastMessage: message,
  };
  expect(previewCandidate([row], "msg", "owner")?.sender.username).toBe("peer");
  expect(previewCandidate([row], "older", "owner")).toBeNull();
  expect(previewCandidate([row], "msg", "peer")).toBeNull();
  expect(previewCandidate([row], "msg", "another")).toBeNull();
  expect(
    previewCandidate([{ ...row, unreadCount: 0 }], "msg", "owner")
  ).toBeNull();
  for (const extra of [
    { deletedAt: "2026-01-02" },
    { expiresAt: "2026-01-02" },
  ]) {
    expect(
      previewCandidate(
        [{ ...row, lastMessage: { ...message, ...extra } }],
        "msg",
        "owner"
      )
    ).toBeNull();
  }
  row.conversation.members[0].mutedAt = "2026-01-01";
  expect(previewCandidate([row], "msg", "owner")).toBeNull();
});
