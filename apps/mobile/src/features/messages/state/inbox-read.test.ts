import { afterEach, expect, test } from "bun:test";

import { conversationListStore } from "./conversation-list-store";
import { invalidateInboxRead, readInbox } from "./inbox-read";

const response = () =>
  Response.json({
    items: [],
    conversations: [],
    hasMore: false,
    nextCursor: null,
  });
const options = { apiBase: "https://example.test", cookie: "session=reader" };

afterEach(() => {
  invalidateInboxRead();
  conversationListStore.reset();
});

test("badge and inbox share one request even when the screen leaves", async () => {
  const pending = Promise.withResolvers<Response>();
  let calls = 0;
  const baseFetch = Object.assign(() => {
    calls += 1;
    return pending.promise;
  }, fetch);
  const screen = readInbox("reader", { ...options, baseFetch }, () => false);
  const observer = readInbox("reader", { ...options, baseFetch }, () => true);
  pending.resolve(response());
  expect(await screen).toBeUndefined();
  const list = await observer;
  expect(list?.items).toEqual([]);
  expect(calls).toBe(1);
  expect(conversationListStore.getSnapshot().loading).toBe(false);
});

test("session invalidation discards an old pending list", async () => {
  const pending = Promise.withResolvers<Response>();
  const baseFetch = Object.assign(() => pending.promise, fetch);
  const screen = readInbox("reader", { ...options, baseFetch }, () => true);
  invalidateInboxRead();
  pending.resolve(response());
  expect(await screen).toBeUndefined();
  expect(conversationListStore.getUpdatedAt()).toBe(0);
});
