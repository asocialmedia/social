import { afterAll, describe, expect, test } from "bun:test";

import {
  messageChannel,
  parseMessageEvent,
  publishMessageCreated,
  publishMessageDeleted,
  serializeMessageEvent,
  redis,
} from "@asm/db";

import {
  captureRedisMessages,
  withoutRedis,
} from "./redis-integration-fixtures";

afterAll(() => redis.disconnect());

describe("message channel naming", () => {
  test("namespaces the channel per conversation", () => {
    expect(messageChannel("convo-1")).toBe("messages:convo-1");
  });
});

describe("publishMessageCreated / publishMessageDeleted", () => {
  test("publishes a serialized event to the conversation channel", async () => {
    const published = await captureRedisMessages(["messages:*"], () =>
      publishMessageCreated("convo-1", { id: "m1", senderId: "u1" })
    );

    expect(published).toHaveLength(1);
    const [channel, payload] = published[0] ?? [];
    expect(channel).toBe("messages:convo-1");
    const parsed = JSON.parse(payload ?? "") as {
      conversationId: string;
      kind: string;
      message: { id: string };
    };
    expect(parsed.kind).toBe("message.created");
    expect(parsed.conversationId).toBe("convo-1");
    expect(parsed.message.id).toBe("m1");
  });

  test("deleted events carry the kind", async () => {
    const published = await captureRedisMessages(["messages:*"], () =>
      publishMessageDeleted("convo-1", { id: "m1" })
    );
    const [, payload] = published[0] ?? [];
    expect(JSON.parse(payload ?? "").kind).toBe("message.deleted");
  });

  test("survives redis failures without throwing", async () => {
    await expect(
      withoutRedis(() => publishMessageCreated("convo-1", { id: "m1" }))
    ).resolves.toBeUndefined();
  });
});

describe("message event (de)serialization", () => {
  test("serialize -> parse round-trips a created event", () => {
    const raw = serializeMessageEvent({
      conversationId: "convo-1",
      kind: "message.created",
      message: { ciphertext: "abc", id: "m1" },
    });
    expect(parseMessageEvent(raw)).toEqual({
      conversation: undefined,
      conversationId: "convo-1",
      kind: "message.created",
      message: { ciphertext: "abc", id: "m1" },
      userId: undefined,
    });
  });

  test("round-trips a conversation.read event", () => {
    // A read event carries the read timestamp, so a receiver can patch its
    // delivery watermark without refetching the conversation detail.
    const raw = serializeMessageEvent({
      conversationId: "convo-1",
      kind: "conversation.read",
      readAt: "2026-01-01T00:00:00.000Z",
      userId: "u1",
    });
    expect(parseMessageEvent(raw)).toEqual({
      conversation: undefined,
      conversationId: "convo-1",
      deliveredAt: undefined,
      kind: "conversation.read",
      message: undefined,
      readAt: "2026-01-01T00:00:00.000Z",
      userId: "u1",
    });
  });

  test("round-trips a typing.started event", () => {
    const raw = serializeMessageEvent({
      conversationId: "convo-1",
      kind: "typing.started",
      userId: "u1",
    });
    expect(parseMessageEvent(raw)).toEqual({
      conversation: undefined,
      conversationId: "convo-1",
      kind: "typing.started",
      message: undefined,
      userId: "u1",
    });
  });

  test("round-trips a message.reacted event", () => {
    const raw = serializeMessageEvent({
      conversationId: "convo-1",
      kind: "message.reacted",
      messageId: "m1",
      userId: "u1",
    });
    expect(parseMessageEvent(raw)).toMatchObject({
      conversationId: "convo-1",
      kind: "message.reacted",
      messageId: "m1",
      userId: "u1",
    });
  });

  test("keeps the incognito session on a reaction event", () => {
    const raw = serializeMessageEvent({
      conversationId: "convo-1",
      kind: "message.reacted",
      messageId: "m1",
      sessionId: "00000000-0000-4000-8000-000000000001",
      userId: "u1",
    });
    expect(parseMessageEvent(raw)?.sessionId).toBe(
      "00000000-0000-4000-8000-000000000001"
    );
  });

  test("round-trips a media.viewOnce.revoked event", () => {
    const raw = serializeMessageEvent({
      conversationId: "convo-1",
      kind: "media.viewOnce.revoked",
      mediaId: "media_1",
    });
    expect(parseMessageEvent(raw)).toMatchObject({
      conversationId: "convo-1",
      kind: "media.viewOnce.revoked",
      mediaId: "media_1",
    });
  });

  test("rejects malformed payloads", () => {
    expect(parseMessageEvent("not json")).toBeNull();
    expect(parseMessageEvent('{"kind":"message.created"}')).toBeNull();
    expect(
      parseMessageEvent('{"kind":"bogus","conversationId":"c","message":{}}')
    ).toBeNull();
    // created events require the message payload
    expect(
      parseMessageEvent('{"kind":"message.created","conversationId":"c"}')
    ).toBeNull();
    // typing events require the sender id
    expect(
      parseMessageEvent('{"kind":"typing.started","conversationId":"c"}')
    ).toBeNull();
    // reaction events require both the target and the actor
    expect(
      parseMessageEvent('{"kind":"message.reacted","conversationId":"c"}')
    ).toBeNull();
    expect(
      parseMessageEvent(
        '{"kind":"message.reacted","conversationId":"c","messageId":"m1"}'
      )
    ).toBeNull();
    // a revoke notice requires the media id
    expect(
      parseMessageEvent(
        '{"kind":"media.viewOnce.revoked","conversationId":"c"}'
      )
    ).toBeNull();
  });
});

test("shared appearance events survive server serialization", () => {
  expect(
    parseMessageEvent(
      serializeMessageEvent({
        conversationId: "den",
        kind: "conversation.appearance.changed",
        userId: "elder",
      })
    )
  ).toMatchObject({
    conversationId: "den",
    kind: "conversation.appearance.changed",
  });
});
test("view-once seen events carry an opaque photo id and reject incomplete frames", () => {
  const event = {
    conversationId: "chat",
    kind: "media.viewOnce.seen" as const,
    mediaId: "photo",
  };
  expect(parseMessageEvent(serializeMessageEvent(event))).toMatchObject(event);
  expect(
    parseMessageEvent(
      JSON.stringify({ conversationId: "chat", kind: "media.viewOnce.seen" })
    )
  ).toBeNull();
});
