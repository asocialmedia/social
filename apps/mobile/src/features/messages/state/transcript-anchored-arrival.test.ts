import { expect, test } from "bun:test";

import type { MessageData } from "../lib/types";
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

test("an arrival past an anchored window flags newer content", () => {
  const store = new TranscriptStore();
  store.replaceWindow("chat", {
    messages: [message("a", 1), message("b", 2)],
    nextCursor: "b",
    previousCursor: null,
  });
  expect(store.getSnapshot("chat").hasMoreNewer).toBe(true);
  store.markNewerAvailable("chat");
  expect(store.getSnapshot("chat").hasMoreNewer).toBe(true);
});

test("a tail window that reaches the live end can be told there is more", () => {
  const store = new TranscriptStore();
  store.setPages("chat", {
    messages: [message("a", 1)],
    nextCursor: null,
    previousCursor: null,
  });
  expect(store.getSnapshot("chat").hasMoreNewer).toBe(false);
  store.markNewerAvailable("chat");
  expect(store.getSnapshot("chat").hasMoreNewer).toBe(true);
});

test("an unknown conversation is left alone", () => {
  const store = new TranscriptStore();
  store.markNewerAvailable("missing");
  expect(store.getSnapshot("missing").hasMoreNewer).toBe(false);
});

test("a live arrival before the first page survives an empty response exactly once", () => {
  const store = new TranscriptStore();
  const row = message("live", 2);
  store.appendMessage("chat", row);
  store.appendMessage("chat", row);
  expect(store.getSnapshot("chat").initialLoaded).toBe(false);
  expect(store.exportCiphertextPages()).toEqual({});
  store.setPages("chat", { messages: [], previousCursor: null });
  expect(store.getSnapshot("chat").messages).toEqual([row]);
});

test("a stale page cannot undo a newer edit or deletion while loading", () => {
  const store = new TranscriptStore();
  const created = { ...message("edited", 2), revision: 1 };
  const edited = { ...created, ciphertext: "changed", revision: 2 };
  const removed = message("removed", 3);
  store.setSnapshotLoading("chat", true);
  store.appendMessage("chat", created);
  store.applyMessageEdit("chat", edited);
  store.appendMessage("chat", removed);
  store.applyMessageDeleted("chat", removed.id, new Date(4000));
  store.setPages("chat", {
    messages: [created, removed],
    previousCursor: "older",
  });
  expect(store.getSnapshot("chat").messages[0]).toEqual(edited);
  expect(store.getSnapshot("chat").messages[1]?.deletedAt).toBeTruthy();
  expect(store.getSnapshot("chat").hasMoreOlder).toBe(true);
  store.setPages("chat", {
    messages: [created, removed],
    previousCursor: null,
  });
  expect(store.getSnapshot("chat").messages[0]).toEqual(edited);
  expect(store.getSnapshot("chat").messages[1]?.deletedAt).toBeTruthy();
});

test("clearing a conversation discards any staged arrivals", () => {
  const store = new TranscriptStore();
  store.setSnapshotLoading("chat", true);
  store.appendMessage("chat", message("live", 1));
  store.clear("chat");
  store.setPages("chat", { messages: [], previousCursor: null });
  expect(store.getSnapshot("chat").messages).toEqual([]);
});

test("an acknowledgement cannot recreate rows after logout or a history clear", () => {
  for (const clearSession of [true, false]) {
    const store = new TranscriptStore();
    const acknowledge = store.captureDelivery();
    if (clearSession) {
      store.clearAll();
    } else {
      store.clear("chat");
    }
    store.setPages("chat", { messages: [], previousCursor: null });
    acknowledge("chat", message("old", 1));
    expect(store.getSnapshot("chat").messages).toEqual([]);
    const current = message("new", 2);
    store.captureDelivery()("chat", current);
    expect(store.getSnapshot("chat").messages).toEqual([current]);
  }
});

test("a different conversation clear does not drop an early acknowledgement", () => {
  const store = new TranscriptStore();
  const acknowledge = store.captureDelivery();
  store.clear("elsewhere");
  const early = message("early", 1);
  acknowledge("chat", early);
  store.setPages("chat", { messages: [], previousCursor: null });
  expect(store.getSnapshot("chat").messages).toEqual([early]);
});

test("a page started before a live reaction preserves the new reaction", () => {
  const store = new TranscriptStore();
  const row = { ...message("reacted", 1), revision: 1, reactions: [] };
  const stalePage = { messages: [row], previousCursor: null };
  store.setPages("chat", stalePage);
  const atRequest = store.getSnapshot("chat").messages;
  const reactions = [{ count: 1, emoji: "👍", reactedByMe: false }];
  store.applyMessageReactions("chat", row.id, reactions);
  store.setPages("chat", stalePage, Date.now(), atRequest);
  expect(store.getSnapshot("chat").messages[0]?.reactions).toEqual(reactions);

  store.setPages(
    "chat",
    stalePage,
    Date.now(),
    store.getSnapshot("chat").messages
  );
  expect(store.getSnapshot("chat").messages[0]?.reactions).toEqual([]);
});
