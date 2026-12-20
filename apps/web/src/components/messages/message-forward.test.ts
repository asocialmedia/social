import { describe, expect, test } from "bun:test";

import type { MessagePayload } from "@/lib/messages/crypto";
import type { MessageData } from "@/lib/messages/types";

import {
  buildForwardPayload,
  canForwardMessagePayload,
  sendPayloadWithRetry,
} from "./message-forward";

const TEXT_PAYLOAD: MessagePayload = {
  content: "hello world",
  replyToId: "reply-1",
  replyToSenderId: "sender-1",
  type: "text",
};

const POST_PAYLOAD: MessagePayload = {
  content: "check this out",
  postId: "post-123",
  replyToId: "reply-2",
  replyToSenderId: "sender-2",
  type: "post",
};

const MEDIA_PAYLOAD: MessagePayload = {
  attachments: [
    {
      height: 100,
      kind: "image",
      ref: "media-1",
      width: 100,
    },
  ],
  content: "photo caption",
  type: "media",
};

const VIEW_ONCE_MEDIA_PAYLOAD: MessagePayload = {
  attachments: [
    {
      height: 100,
      kind: "view-once",
      ref: "media-2",
      width: 100,
    },
  ],
  type: "media",
};

describe("canForwardMessagePayload", () => {
  test("allows live decrypted text and post payloads", () => {
    expect(canForwardMessagePayload(TEXT_PAYLOAD, false)).toBe(true);
    expect(canForwardMessagePayload(POST_PAYLOAD, false)).toBe(true);
  });

  test("blocks deleted, pending, error, media, view-once, and empty payloads", () => {
    expect(canForwardMessagePayload(TEXT_PAYLOAD, true)).toBe(false);
    expect(canForwardMessagePayload(POST_PAYLOAD, true)).toBe(false);
    expect(canForwardMessagePayload(null, false)).toBe(false);
    expect(canForwardMessagePayload(undefined, false)).toBe(false);
    expect(canForwardMessagePayload("pending", false)).toBe(false);
    expect(canForwardMessagePayload("error", false)).toBe(false);
    expect(canForwardMessagePayload(MEDIA_PAYLOAD, false)).toBe(false);
    expect(canForwardMessagePayload(VIEW_ONCE_MEDIA_PAYLOAD, false)).toBe(
      false
    );
    expect(
      canForwardMessagePayload({ content: "   ", type: "text" }, false)
    ).toBe(false);
    expect(
      canForwardMessagePayload(
        { content: "hi", postId: "  ", type: "post" },
        false
      )
    ).toBe(false);
  });
});

describe("buildForwardPayload", () => {
  test("forwards text payload without leaking reply linkage", () => {
    expect(buildForwardPayload(TEXT_PAYLOAD, "   ")).toEqual({
      content: "hello world",
      type: "text",
    });
    expect(buildForwardPayload(TEXT_PAYLOAD, "  override  ")).toEqual({
      content: "override",
      type: "text",
    });
  });

  test("forwards post payload preserving postId and dropping reply linkage", () => {
    expect(buildForwardPayload(POST_PAYLOAD, "")).toEqual({
      content: "check this out",
      postId: "post-123",
      type: "post",
    });
    expect(buildForwardPayload(POST_PAYLOAD, "  new note  ")).toEqual({
      content: "new note",
      postId: "post-123",
      type: "post",
    });
  });

  test("returns null for unsupported or deleted payloads", () => {
    expect(buildForwardPayload(MEDIA_PAYLOAD, "caption")).toBeNull();
    expect(buildForwardPayload(VIEW_ONCE_MEDIA_PAYLOAD, "caption")).toBeNull();
    expect(buildForwardPayload(TEXT_PAYLOAD, "caption", true)).toBeNull();
    expect(buildForwardPayload("error", "caption")).toBeNull();
    expect(buildForwardPayload("pending", "caption")).toBeNull();
  });
});

describe("sendPayloadWithRetry", () => {
  test("retries once with the server expected ratchet index on 409 conflict", async () => {
    const indices: number[] = [];
    const sentRow = { id: "msg-sent" } as MessageData;
    const fakeKey = {} as CryptoKey;
    const result = await sendPayloadWithRetry(
      { content: "forwarded", type: "text" },
      fakeKey,
      "peer-1",
      "me-1",
      {
        createConversation: () => ({ conversation: { id: "conv-2" } }),
        ensureConversationKeys: () => new Uint8Array([1, 2, 3]),
        fetchConversationDetail: () => ({ mySentCount: 4 }),
        isIndexConflict: (error) =>
          error instanceof Error && error.message === "conflict" ? 7 : null,
        sendEncryptedMessage: (
          _conversationId,
          _rootKey,
          _senderId,
          ratchetIndex
        ) => {
          indices.push(ratchetIndex);
          if (ratchetIndex === 4) {
            throw new Error("conflict");
          }
          return sentRow;
        },
      }
    );
    expect(indices).toEqual([4, 7]);
    expect(result).toEqual({ conversationId: "conv-2", sent: sentRow });
  });

  test("throws when conversation keys cannot be prepared", async () => {
    const fakeKey = {} as CryptoKey;
    await expect(
      sendPayloadWithRetry(
        { content: "forwarded", type: "text" },
        fakeKey,
        "peer-1",
        "me-1",
        {
          createConversation: () => ({ conversation: { id: "conv-2" } }),
          ensureConversationKeys: () => null,
          fetchConversationDetail: () => ({ mySentCount: 0 }),
          isIndexConflict: () => null,
          sendEncryptedMessage: () => ({ id: "unused" }) as MessageData,
        }
      )
    ).rejects.toThrow("Couldn't prepare conversation keys");
  });
});
