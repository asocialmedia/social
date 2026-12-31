import { afterEach, expect, mock, test } from "bun:test";

import { conversationListStore } from "./conversation-list-store";
import {
  clearMessageCacheSession,
  hydrateMessageCache,
  messageCacheScope,
  purgeCachedConversation,
} from "./message-cache";
import { transcriptStore } from "./transcript-store";

const readSnapshot = mock((): Promise<unknown> =>
  Promise.resolve({ entries: {} })
);
const writeSnapshot = mock(() => Promise.resolve());
mock.module("@/lib/cache/persistent-file", () => ({
  readSnapshot,
  writeSnapshot,
}));
const api = "https://example.test";
function list(id: string) {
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
    hasMore: false,
    nextCursor: null,
    items: [{ conversation, isNew: false, lastMessage: null, unreadCount: 0 }],
  };
}

function storedList() {
  return {
    entries: {
      messages: {
        fetchedAt: Date.now(),
        data: {
          scope: messageCacheScope(api, "me", "identity"),
          list: list("old"),
          listFetchedAt: 1,
          transcripts: {},
        },
      },
    },
  };
}

afterEach(() => {
  clearMessageCacheSession();
  conversationListStore.reset();
  transcriptStore.clearAll();
});

test("first identity hydration retains the authenticated inbox fetched while keys were loading", async () => {
  conversationListStore.replaceAll(list("live"), "me");
  readSnapshot.mockResolvedValueOnce(storedList());
  await hydrateMessageCache(api, "me", "identity");
  expect(conversationListStore.getSnapshot().rows[0]?.conversation.id).toBe(
    "live"
  );
  await hydrateMessageCache(api, "other", "identity");
  expect(conversationListStore.getSnapshot().rows).toEqual([]);
});

test("a stale disk read cannot displace newer inbox or transcript data", async () => {
  const deferred = Promise.withResolvers<unknown>();
  readSnapshot.mockImplementationOnce(() => deferred.promise);
  const hydration = hydrateMessageCache(api, "me", "identity");
  conversationListStore.replaceAll(list("live"), "me");
  transcriptStore.setPages("chat", { messages: [], previousCursor: null }, 10);
  const stored = storedList();
  stored.entries.messages.data.transcripts = {
    chat: { fetchedAt: 1, page: { messages: [], previousCursor: null } },
  };
  deferred.resolve(stored);
  await hydration;
  expect(conversationListStore.getSnapshot().rows[0]?.conversation.id).toBe(
    "live"
  );
  expect(transcriptStore.getUpdatedAt("chat")).toBe(10);
});

test("stalled disk IO times out and a late result is ignored", async () => {
  const deferred = Promise.withResolvers<unknown>();
  readSnapshot.mockImplementationOnce(() => deferred.promise);
  const hydration = hydrateMessageCache(api, "me", "identity");
  expect(hydrateMessageCache(api, "me", "identity")).toBe(hydration);
  await hydration;
  deferred.resolve(storedList());
  await Promise.resolve();
  expect(conversationListStore.getSnapshot().rows).toEqual([]);
}, 3000);

const deletedFiles: string[] = [];
mock.module("expo-file-system", () => ({
  Paths: { cache: "test" },
  File: class {
    exists = true;
    name: string;
    constructor(_directory: string, name: string) {
      this.name = name;
    }
    delete() {
      deletedFiles.push(this.name);
    }
  },
}));

test("an account switch during a purge never deletes the new owner's file", async () => {
  await hydrateMessageCache(api, "me", "identity");
  await purgeCachedConversation("chat");
  const original = deletedFiles.at(-1);
  expect(original).toBeTruthy();
  const purge = purgeCachedConversation("chat");
  await hydrateMessageCache(api, "other", "identity");
  await purge;
  expect(deletedFiles.at(-1)).toBe(original);
});

test("purging during hydration ignores old rows but keeps future writes enabled", async () => {
  writeSnapshot.mockClear();
  const deferred = Promise.withResolvers<unknown>();
  readSnapshot.mockImplementationOnce(() => deferred.promise);
  const hydration = hydrateMessageCache(api, "me", "identity");
  await purgeCachedConversation("chat");
  deferred.resolve(storedList());
  await hydration;
  expect(conversationListStore.getSnapshot().rows).toEqual([]);
  conversationListStore.replaceAll(list("live"), "me");
  await Bun.sleep(600);
  expect(writeSnapshot).toHaveBeenCalledTimes(1);
});
