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
import { transferParts } from "@asm/media";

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

test("a queued comment upload cannot allocate media after switching accounts", async () => {
  const response = await initiate({
    ...base,
    expectedViewerId: "previous-viewer",
    purpose: "comment",
  });
  expect(response.status).toBe(409);
  expect(await tables.PostMedia.where({ userId }).all()).toEqual([]);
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

test("rejects video beyond 1 GiB before allocating storage", async () => {
  const response = await initiate({
    name: "large.mp4",
    purpose: "post",
    size: 1024 ** 3 + 1,
    type: "video/mp4",
  });
  expect(response.status).toBe(413);
  expect(await tables.PostMedia.where({ userId }).all()).toEqual([]);
});

test("nonempty multipart PUTs assemble, replay and finalize without another signing request", async () => {
  const size =
    process.env.ASM_TEST_GIB_UPLOAD === "1" ? 1024 ** 3 : 64 * 1024 ** 2 + 1;
  const response = await initiate({
    name: "movie.mp4",
    purpose: "post",
    size,
    type: "video/mp4",
  });
  expect(response.status).toBe(200);
  const { mediaId, multipartUpload } = await response.json();
  const { partUrls, partSize, uploadId } = multipartUpload;
  expect(partUrls).toHaveLength(Math.ceil(size / (16 * 1024 ** 2)));
  const chunk = new Uint8Array(partSize).fill(19);
  const parts: { partNumber: number; eTag: string | null }[] = [];
  await transferParts(partUrls.length, async (index) => {
    const url = partUrls[index];
    const result = await fetch(url, {
      method: "PUT",
      body: chunk.subarray(0, Math.min(partSize, size - index * partSize)),
    });
    expect(result.status).toBe(200);
    parts[index] = { partNumber: index + 1, eTag: result.headers.get("etag") };
  });
  const { POST: complete } = await import("../complete/route");
  const { POST: finalize } = await import("../finalize/route");
  const request = (action: string) =>
    new Request(`http://localhost/api/upload/${action}`, {
      method: "POST",
      body: JSON.stringify({ mediaId, parts, uploadId }),
    });
  const first = await complete(request("complete"));
  expect(first.status).toBe(200);
  const replay = await complete(request("complete"));
  expect(replay.status).toBe(200);
  const result = await finalize(request("finalize"));
  expect(result.status).toBe(200);
  expect(await tables.PostMedia.first({ id: mediaId })).toMatchObject({
    status: "QUARANTINED",
    size,
  });
  const job = await queue.getJob(`scan-${mediaId}`);
  expect(job).toBeDefined();
  expect(job?.opts.priority).toBe(3);
  await job?.remove();
  const retry = await finalize(request("finalize"));
  expect(retry.status).toBe(200);
  const recovered = await queue.getJob(`scan-${mediaId}`);
  expect(recovered).toBeDefined();
  expect(recovered?.opts.priority).toBe(3);
  await recovered?.remove();
}, 60_000);
