import { expect, test } from "bun:test";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import type { ConversationDetailResponse } from "./client";
import { createConversationReceipts } from "./conversation-receipts";
import { peerWatermarks } from "./message-receipts";

const joined = new Date("2026-01-01T00:00:00Z");
const at = "2026-01-02T00:00:00Z";
const later = "2026-01-03T00:00:00Z";

function detail(ids = ["me", "a", "b"]): ConversationDetailResponse {
  return {
    conversation: {
      createdAt: joined,
      updatedAt: joined,
      id: "room",
      keys: [],
      members: ids.map((id) => ({
        conversationId: "room",
        createdAt: joined,
        userId: id,
        lastDeliveredAt: null,
        lastReadAt: null,
        user: {
          avatarUrl: null,
          badge: null,
          badges: [],
          communityMemberships: [],
          displayName: id,
          id,
          messageIdentity: null,
          username: id,
        },
      })),
      pairKey: null,
      type: "DEN",
    },
    keys: [],
    mySentCount: 1,
    prefs: {
      mutedAt: null,
      themeKey: null,
      wallpaperDim: null,
      wallpaperKey: null,
      wallpaperMediaId: null,
    },
  };
}

test("early acknowledgements wait for the active roster and require every peer", async () => {
  const client = new QueryClient();
  const receipts = createConversationReceipts(client, "room", "me");
  const response = Promise.withResolvers<ConversationDetailResponse>();
  const request = client.fetchQuery({
    ...receipts.options,
    queryFn: () => response.promise,
  });
  receipts.receive("room", "a", later, true);
  receipts.receive("room", "a", at, true);
  receipts.receive("room", "b", at, false);
  receipts.receive("other", "b", at, true);
  receipts.receive("room", "me", at, true);
  receipts.receive("room", "left", at, true);
  receipts.receive("room", "unknown", at, true);
  const first = detail(["me", "a", "b", "left"]);
  first.conversation.members[3].leftAt = joined;
  response.resolve(first);
  await request;
  const cached = () =>
    client.getQueryData<ConversationDetailResponse>(receipts.options.queryKey)
      ?.conversation.members;
  expect(cached()?.[0].lastReadAt).toBeNull();
  expect(cached()?.[3].lastReadAt).toBeNull();
  expect(cached()?.[1].lastReadAt).toEqual(new Date(later));
  expect(peerWatermarks(cached(), "me")).toEqual({
    deliveredAt: Date.parse(at),
    readAt: null,
  });
  receipts.receive("room", "b", at, true);
  expect(peerWatermarks(cached(), "me").readAt).toBe(Date.parse(at));
  const next = detail(["me", "a", "b", "unknown"]);
  client.setQueryData(receipts.options.queryKey, next);
  expect(peerWatermarks(cached(), "me").readAt).toBeNull();
  client.clear();
});

test("reopen shows cached receipts immediately, refetches fresh detail and keeps newer live positions", async () => {
  const client = new QueryClient();
  const first = createConversationReceipts(client, "room", "me");
  await client.fetchQuery({
    ...first.options,
    queryFn: () => Promise.resolve(detail(["me", "a"])),
  });
  first.receive("room", "a", at, true);
  const reopened = createConversationReceipts(client, "room", "me");
  const response = Promise.withResolvers<ConversationDetailResponse>();
  const observer = new QueryObserver(client, {
    ...reopened.options,
    staleTime: 300_000,
    queryFn: () => response.promise,
  });
  const unsubscribe = observer.subscribe(() => {});
  const marks = () =>
    peerWatermarks(
      observer.getCurrentResult().data?.conversation.members,
      "me"
    );
  try {
    expect(marks().readAt).toBe(Date.parse(at));
    expect(observer.getCurrentResult().isFetching).toBe(true);
    reopened.receive("room", "a", later, true);
    reopened.receive("room", "a", at, false);
    const stale = detail(["me", "a"]);
    stale.prefs.themeKey = "new";
    response.resolve(stale);
    await observer.refetch({ cancelRefetch: false });
    expect(marks()).toEqual({
      deliveredAt: Date.parse(later),
      readAt: Date.parse(later),
    });
    expect(observer.getCurrentResult().data?.prefs.themeKey).toBe("new");
    expect(
      client.getQueryData(
        createConversationReceipts(client, "room", "a").options.queryKey
      )
    ).toBeUndefined();
    expect(
      client.getQueryData(
        createConversationReceipts(client, "other", "me").options.queryKey
      )
    ).toBeUndefined();
  } finally {
    unsubscribe();
    client.clear();
  }
});

test("departures remove cached positions and a returning member cannot inherit an earlier receipt", async () => {
  const client = new QueryClient();
  const receipts = createConversationReceipts(client, "room", "me");
  const read = () =>
    client.getQueryData<ConversationDetailResponse>(receipts.options.queryKey)
      ?.conversation.members[1].lastReadAt;
  await client.fetchQuery({
    ...receipts.options,
    queryFn: () => Promise.resolve(detail(["me", "a"])),
  });
  receipts.receive("room", "a", at, true);
  expect(read()).toEqual(new Date(at));
  const rejoined = detail(["me", "a"]);
  rejoined.conversation.members[1].membershipWindows = [
    { after: later, before: null },
  ];
  client.setQueryData(receipts.options.queryKey, rejoined);
  expect(read()).toBeNull();
  receipts.receive("room", "a", later, true);
  expect(read()).toEqual(new Date(later));
  const departed = detail(["me", "a"]);
  departed.conversation.members[0].leftAt = new Date(later);
  client.setQueryData(receipts.options.queryKey, departed);
  receipts.receive("room", "a", later, true);
  expect(read()).toBeNull();
  client.clear();
});
