import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  closeQueueConnections,
  getQueue,
  MEDIA_SCAN_QUEUE,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Upload initiation tests");
const tables = prisma.orm.public;
const queue = getQueue(MEDIA_SCAN_QUEUE);
let userId: string;
let conversationId: string;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => ({ user: { id: userId } }),
}));
const { POST } = await import("./route");

beforeEach(async () => {
  userId = await users.create();
  const conversation = await tables.MessageConversations.create({});
  conversationId = conversation.id;
});
afterEach(async () => {
  const media = await tables.PostMedia.where({ userId }).all();
  await Promise.all(
    media.map(async ({ id }) => {
      const job = await queue.getJob(`media-cleanup-${id}`);
      await job?.remove();
    })
  );
  await tables.PostMedia.where({ userId }).deleteAndCount();
  await tables.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closeQueueConnections();
  await closePrisma();
});

const base = {
  name: "photo.png",
  purpose: "message",
  size: 1024,
  type: "image/png",
};
const initiate = (body: Record<string, unknown>) =>
  POST(
    new Request("http://localhost/api/upload/initiate", {
      body: JSON.stringify(body),
      method: "POST",
    })
  );
const insertMember = (left: boolean) =>
  tables.MessageConversationMembers.create({
    conversationId,
    leftAt: left ? toPrismaDateTime(new Date()) : null,
    unreadCount: 0,
    userId,
  });

test("a conversation is required for message attachments", async () => {
  const response = await initiate(base);
  expect(response.status).toBe(400);
  expect(await tables.PostMedia.where({ userId }).all()).toEqual([]);
});

test.each([false, true])(
  "rejects a nonmember or departed member before creating media (%s)",
  async (departed) => {
    if (departed) {
      await insertMember(true);
    }
    const response = await initiate({ ...base, conversationId });
    expect(response.status).toBe(403);
    expect(await tables.PostMedia.where({ userId }).all()).toEqual([]);
  }
);

test("an active member can initiate a linked upload with dimensions", async () => {
  await insertMember(false);
  const response = await initiate({
    ...base,
    conversationId,
    height: 240,
    width: 320,
  });
  expect(response.status).toBe(200);
  const { mediaId, uploadUrl } = await response.json();
  expect(uploadUrl).toBeString();
  expect(await tables.PostMedia.first({ id: mediaId })).toMatchObject({
    height: 240,
    messageConversationId: conversationId,
    status: "UPLOADING",
    userId,
    width: 320,
  });
});

test("post uploads can be initiated without a conversation or membership", async () => {
  const response = await initiate({ ...base, purpose: "post" });
  expect(response.status).toBe(200);
  const { mediaId } = await response.json();
  expect(await tables.PostMedia.first({ id: mediaId })).toMatchObject({
    messageConversationId: null,
    status: "UPLOADING",
    userId,
  });
});
