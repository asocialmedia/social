import { expect, test } from "bun:test";

import type { ConversationListResponse } from "../lib/client";
import type { MessageData } from "../lib/types";
import { ConversationListStore } from "./conversation-list-store";
import { messageCacheScope } from "./message-cache";
import { TranscriptStore } from "./transcript-store";

function message(id: string, seconds: number): MessageData {
  return {
    ciphertext: `encrypted-${id}`,
    conversationId: "chat",
    createdAt: new Date(seconds * 1000).toISOString(),
    deletedAt: null,
    editedAt: null,
    id,
    iv: "iv",
    ratchetIndex: seconds,
    senderId: "peer",
  };
}

function list(id = "chat"): ConversationListResponse {
  const conversation = {
    createdAt: "2026-01-01",
    id,
    keys: [],
    members: [],
    pairKey: null,
    updatedAt: "2026-01-01",
  };
  return {
    conversations: [conversation],
    hasMore: true,
    items: [
      {
        conversation,
        isNew: false,
        lastMessage: message("last", 3),
        unreadCount: 2,
      },
    ],
    nextCursor: id,
  };
}

test("background conversation refresh retains plaintext in memory and never exports it", () => {
  const store = new ConversationListStore();
  store.replaceAll(list(), "me", 123);
  store.applyPreview(
    new Map([["last", { content: "PRIVATE PLAINTEXT", type: "text" }]])
  );
  const payload = store.getSnapshot().rows[0]?.payload;
  store.replaceAll(list(), "me", 456);
  expect(store.getSnapshot().rows[0]?.payload).toBe(payload);
  expect(store.getSnapshot().rows[0]?.preview).toContain("PRIVATE PLAINTEXT");
  expect(JSON.stringify(store.exportCiphertextResponse())).not.toContain(
    "PRIVATE PLAINTEXT"
  );
  expect(store.getUpdatedAt()).toBe(456);
  const deleted = list();
  if (deleted.items[0]?.lastMessage) {
    deleted.items[0].lastMessage.deletedAt = "2026-01-02";
  }
  store.replaceAll(deleted, "me");
  expect(store.getSnapshot().rows[0]?.payload).toBeUndefined();
  store.replaceAll(list(), "another-account");
  expect(store.getSnapshot().rows[0]?.payload).toBeUndefined();
});

test("activity between drawer opens expires freshness without removing chat shortcuts", () => {
  const store = new ConversationListStore();
  store.replaceAll(list(), "me", 123);
  const { rows } = store.getSnapshot();
  store.markStale();
  expect(store.getUpdatedAt()).toBe(0);
  expect(store.getSnapshot().rows).toBe(rows);
  store.replaceAll(list(), "me", 456);
  expect(store.getUpdatedAt()).toBe(456);
});

test("first-page conversation polling retains already loaded older pages and cursor", () => {
  const store = new ConversationListStore();
  store.replaceAll(list("first"), "me");
  store.appendOlder(list("older"), "me");
  store.replaceAll(list("first"), "me", 456, true);
  expect(store.getSnapshot().rows.map((row) => row.conversation.id)).toEqual([
    "first",
    "older",
  ]);
  expect(store.getSnapshot().nextCursor).toBe("older");
});

test("filtered empty inbox pages preserve same-account rows and their cursor", () => {
  const store = new ConversationListStore();
  store.replaceAll(list("first"), "me");
  store.appendOlder(list("older"), "me");
  const partial = {
    conversations: [],
    items: [],
    hasMore: true,
    nextCursor: null,
  };
  store.replaceAll(partial, "me", 456, true);
  expect(store.getSnapshot().rows.map((row) => row.conversation.id)).toEqual([
    "first",
    "older",
  ]);
  expect(store.getSnapshot().nextCursor).toBe("older");
  expect(store.getSnapshot().hasMore).toBe(true);
  store.replaceAll(partial, "other", 457, true);
  expect(store.getSnapshot().rows).toEqual([]);
  expect(store.getSnapshot().nextCursor).toBeNull();
});

test("newest-message refresh preserves loaded history, row identity, order and terminal older cursor", () => {
  const store = new TranscriptStore();
  const newest = message("new", 3);
  store.setPages("chat", { messages: [newest], previousCursor: "new" });
  store.prependOlder("chat", {
    messages: [message("old", 1), message("middle", 2)],
    previousCursor: null,
  });
  store.setPages(
    "chat",
    { messages: [{ ...newest }, message("arrival", 4)], previousCursor: "new" },
    456
  );
  expect(store.getSnapshot("chat").messages.map((row) => row.id)).toEqual([
    "old",
    "middle",
    "new",
    "arrival",
  ]);
  expect(store.getSnapshot("chat").messages[2]).toBe(newest);
  expect(store.getSnapshot("chat").hasMoreOlder).toBe(false);
  expect(store.getUpdatedAt("chat")).toBe(456);
  store.setPages("chat", {
    messages: [{ ...newest, ciphertext: "edited", editedAt: "2026-01-02" }],
    previousCursor: "new",
  });
  expect(store.getSnapshot("chat").messages[2]?.ciphertext).toBe("edited");
  expect(store.exportCiphertextPages().chat?.page.messages).toHaveLength(4);
  store.clearAll();
  expect(store.exportCiphertextPages()).toEqual({});
});

test("unchanged background transcript checks do not notify or re-render readers", () => {
  const store = new TranscriptStore();
  const first = message("first", 1);
  store.setPages("chat", { messages: [first], previousCursor: null });
  let renders = 0;
  store.subscribe(() => {
    renders += 1;
  });
  store.setSnapshotLoading("chat", true);
  store.setPages(
    "chat",
    { messages: [{ ...first }], previousCursor: null },
    789
  );
  expect(renders).toBe(0);
  expect(store.getUpdatedAt("chat")).toBe(789);
});

test("disk cache follows the recovered identity so a self-reset never resurrects old local history", () => {
  const original = messageCacheScope(
    "https://api.example",
    "alice",
    "old-public-key"
  );
  expect(
    messageCacheScope("https://api.example", "alice", "old-public-key")
  ).toBe(original);
  expect(
    messageCacheScope("https://api.example", "alice", "new-public-key")
  ).not.toBe(original);
  expect(
    messageCacheScope("https://api.example", "bob", "old-public-key")
  ).not.toBe(original);
  expect(
    messageCacheScope("https://other.example", "alice", "old-public-key")
  ).not.toBe(original);
});

test("search anchors replace the window without manufacturing a gap or losing receipts", () => {
  const store = new TranscriptStore();
  store.setPages("chat", {
    messages: [message("new-1", 100), message("new-2", 101)],
    nextCursor: null,
    previousCursor: "older",
  });
  store.setPeerWatermarks("chat", { deliveredAt: 99_000, readAt: 100_000 });
  store.replaceWindow("chat", {
    messages: [message("anchor-1", 10), message("anchor-2", 11)],
    nextCursor: "newer",
    previousCursor: "before-anchor",
  });
  expect(store.getSnapshot("chat").messages.map((row) => row.id)).toEqual([
    "anchor-1",
    "anchor-2",
  ]);
  expect(store.getSnapshot("chat").hasMoreNewer).toBe(true);
  expect(store.getSnapshot("chat").peerWatermarks.readAt).toBe(100_000);
  store.replaceWindow("chat", {
    messages: [message("new-1", 100), message("new-2", 101)],
    nextCursor: null,
    previousCursor: "older",
  });
  expect(store.getSnapshot("chat").messages.map((row) => row.id)).toEqual([
    "new-1",
    "new-2",
  ]);
  expect(store.getSnapshot("chat").hasMoreNewer).toBe(false);
});

test("a complete inbox refresh removes vanished conversations and stale previews", () => {
  const store = new ConversationListStore();
  store.replaceAll(list("first"), "me");
  store.appendOlder(list("gone"), "me");
  store.setSnapshot({ refreshing: true });
  store.replaceAll(
    { ...list("first"), hasMore: false, nextCursor: null },
    "me",
    456,
    true
  );
  expect(store.getSnapshot().refreshing).toBe(false);
  expect(store.getSnapshot().rows.map((row) => row.conversation.id)).toEqual([
    "first",
  ]);
  expect(store.exportCiphertextResponse().nextCursor).toBeNull();
  store.replaceAll(
    { items: [], conversations: [], hasMore: false, nextCursor: null },
    "me",
    789,
    true
  );
  expect(store.getSnapshot().rows).toHaveLength(0);
});
