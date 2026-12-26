// oxlint-disable unicorn/no-await-expression-member -- Assert response fields directly for route outcomes.
import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis, toPrismaDateTime } from "@asm/db";
import {
  STICKER_LIBRARY_MAX_BYTES,
  STICKER_LIBRARY_MAX_ITEMS,
} from "@asm/media";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from "@aws-sdk/client-s3";

import { ASMOB_BUCKET, asmobClient } from "@/lib/media/object-storage";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run sticker route tests with bun run test --integration.");
}

let viewer: string | null;
let viewerId: string;
let senderId: string;
let conversationId: string;
let mediaId: string;
let messageId: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { POST } = await import("./route");
const { GET } = await import("../membership/route");

const tables = prisma.orm.public;
const variants = ["full", "thumb"] as const;
const variantKey = (variant: (typeof variants)[number]) =>
  `test/stickers/${mediaId}/${variant}.webp`;
const viewerMedia = () => tables.PostMedia.where({ userId: viewerId }).all();

beforeEach(async () => {
  viewerId = crypto.randomUUID();
  viewer = viewerId;
  senderId = crypto.randomUUID();
  conversationId = crypto.randomUUID();
  mediaId = crypto.randomUUID();
  messageId = crypto.randomUUID();
  await tables.Users.createAll(
    [senderId, viewerId].map((id) => ({
      displayName: "Sticker route fixture",
      email: `${id}@example.test`,
      id,
      username: id,
    }))
  );
  await tables.MessageConversations.create({ id: conversationId });
  await tables.MessageConversationMembers.createAll(
    [senderId, viewerId].map((userId) => ({ conversationId, userId }))
  );
  await tables.Messages.create({
    ciphertext: "fixture",
    conversationId,
    id: messageId,
    iv: "fixture",
    senderId,
  });
  await tables.PostMedia.create({
    _type: "IMAGE",
    id: mediaId,
    messageConversationId: conversationId,
    mimeType: "image/webp",
    status: "READY",
    url: "",
    userId: senderId,
  });
  await tables.MessageMediaLinks.create({ mediaId, messageId });
  await tables.PostMediaDerivatives.createAll(
    variants.map((variant) => ({
      height: 128,
      key: variantKey(variant),
      kind: "sticker",
      mediaId,
      mimeType: "image/webp",
      pipelineVersion: "1",
      sizeBytes: variant.length,
      variant,
      width: 128,
    }))
  );
  await Promise.all(
    variants.map((variant) =>
      asmobClient.send(
        new PutObjectCommand({
          Body: variant,
          Bucket: ASMOB_BUCKET,
          Key: variantKey(variant),
        })
      )
    )
  );
});

afterEach(async () => {
  await tables.Communities.where({ ownerId: senderId }).deleteAndCount();
  await tables.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await tables.PostMedia.where((media) =>
    media.userId.in([viewerId, senderId])
  ).deleteAndCount();
  await tables.Users.where((user) =>
    user.id.in([viewerId, senderId])
  ).deleteAndCount();
});

afterAll(async () => {
  asmobClient.destroy();
  redis.disconnect();
  await closePrisma();
});

function save(source = "messages", sourceMessageId = messageId) {
  return POST(
    new Request("http://localhost/api/stickers/save", {
      body: JSON.stringify({ mediaId, messageId: sourceMessageId, source }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    })
  );
}

function lookup() {
  return GET(
    new Request(
      `http://localhost/api/stickers/membership?mediaId=${mediaId}&messageId=${messageId}`
    )
  );
}

async function copiedObjects() {
  const objects = await asmobClient.send(
    new ListObjectsV2Command({
      Bucket: ASMOB_BUCKET,
      Prefix: `stickers/${viewerId}/`,
    })
  );
  return objects.Contents ?? [];
}

async function expectNoCopy() {
  expect(await copiedObjects()).toEqual([]);
  expect(await viewerMedia()).toEqual([]);
}

async function rejectMembership() {
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: viewerId,
  }).deleteFirst();
}

async function seedLibrary(byteSize: number, count: number) {
  const ids = Array.from({ length: count }, () => crypto.randomUUID());
  await tables.PostMedia.createAll(
    ids.map((id) => ({
      _type: "IMAGE",
      id,
      mimeType: "image/webp",
      status: "READY",
      stickerSource: true,
      url: "",
      userId: viewerId,
    }))
  );
  await tables.UserStickers.createAll(
    ids.map((id) => ({
      animated: false,
      byteSize,
      mediaId: id,
      name: "Fixture",
      userId: viewerId,
    }))
  );
  return ids;
}

test("requires authentication before saving or looking up stickers", async () => {
  viewer = null;
  expect((await save()).status).toBe(401);
  expect((await lookup()).status).toBe(401);
  await expectNoCopy();
});

test("does not save or expose stickers without conversation membership", async () => {
  await rejectMembership();
  expect((await save()).status).toBe(404);
  expect((await lookup()).status).toBe(404);
  await expectNoCopy();
});

test("rejects view-once media and links", async () => {
  await tables.PostMedia.where({ id: mediaId }).updateFirst({
    messageViewOnce: true,
  });
  expect((await save()).status).toBe(404);
  await tables.PostMedia.where({ id: mediaId }).updateFirst({
    messageViewOnce: false,
  });
  await tables.MessageMediaLinks.where({ mediaId, messageId }).updateFirst({
    viewOnce: true,
  });
  expect((await save()).status).toBe(404);
  await expectNoCopy();
});

test("rejects incognito media", async () => {
  const session = await tables.MessageIncognitoSessions.create({
    conversationId,
    startedByName: "Fixture",
  });
  await tables.PostMedia.where({ id: mediaId }).updateFirst({
    incognitoSessionId: session.id,
  });
  expect((await save()).status).toBe(404);
  await expectNoCopy();
});

test("rejects deleted and disappearing source messages", async () => {
  const now = toPrismaDateTime(new Date());
  await tables.Messages.where({ id: messageId }).updateFirst({
    deletedAt: now,
  });
  expect((await save()).status).toBe(404);
  await tables.Messages.where({ id: messageId }).updateFirst({
    deletedAt: null,
    expiresAt: now,
  });
  expect((await save()).status).toBe(404);
  await expectNoCopy();
});

async function expectSavedCopy(originId: string) {
  const [saved] = await viewerMedia();
  expect(saved).toMatchObject({
    messageConversationId: null,
    stickerSource: true,
    techMetadata: { stickerOriginMediaId: originId },
    userId: viewerId,
    visibility: "PRIVATE",
  });
  expect(saved?.id).not.toBe(mediaId);
  const copies = await copiedObjects();
  expect(copies).toHaveLength(2);
  const bytes = await Promise.all(
    copies.map(async ({ Key }) => {
      const object = await asmobClient.send(
        new GetObjectCommand({ Bucket: ASMOB_BUCKET, Key })
      );
      return object.Body?.transformToString();
    })
  );
  expect(bytes.toSorted()).toEqual([...variants].toSorted());
  expect(await redis.get(`user:storage:${viewerId}`)).toBe("9");
}

test("copies both variants into a private owner-bound source and preserves the original identity", async () => {
  const origin = crypto.randomUUID();
  await tables.PostMedia.where({ id: mediaId }).updateFirst({
    techMetadata: { stickerOriginMediaId: origin },
  });
  expect((await save()).status).toBe(201);
  await expectSavedCopy(origin);
});

test("enforces the 1,000 item quota and cleans copied objects", async () => {
  await seedLibrary(1, STICKER_LIBRARY_MAX_ITEMS);
  const response = await save();
  expect(response.status).toBe(409);
  expect((await response.json()).error).toContain("1,000");
  expect(await copiedObjects()).toEqual([]);
  expect(await viewerMedia()).toHaveLength(STICKER_LIBRARY_MAX_ITEMS);
});

test("enforces the library byte quota and cleans copied objects", async () => {
  await seedLibrary(STICKER_LIBRARY_MAX_BYTES, 1);
  const response = await save();
  expect(response.status).toBe(409);
  expect((await response.json()).error).toContain("storage limit");
  expect(await copiedObjects()).toEqual([]);
  expect(await viewerMedia()).toHaveLength(1);
});

test("cleans the first object when the second copy fails in storage", async () => {
  await asmobClient.send(
    new DeleteObjectCommand({ Bucket: ASMOB_BUCKET, Key: variantKey("thumb") })
  );
  expect((await save()).status).toBe(409);
  await expectNoCopy();
});

const communityStickerPayload = (id: string) => ({
  kind: "image",
  presentation: "sticker",
  sticker: { animated: false, mediaId: id, version: 1 },
  type: "media",
  url: `/api/media/${id}/v/sticker-full.webp`,
});

test("checks community room access and payload media identity before saving", async () => {
  const community = await tables.Communities.create({
    _type: "PRIVATE",
    description: "Sticker fixture",
    name: "Sticker fixture",
    ownerId: senderId,
    slug: `sticker-${mediaId}`,
  });
  const room = await tables.CommunityChatRooms.create({
    channelType: "TEXT",
    communityId: community.id,
    creatorId: senderId,
    name: "General",
    slug: "general",
  });
  const message = await tables.CommunityChatMessages.create({
    changeSequence: 1n,
    payload: communityStickerPayload(mediaId),
    roomId: room.id,
    senderId,
    sequence: 1n,
  });
  expect((await save("community", message.id)).status).toBe(404);
  await tables.CommunityMembers.create({
    communityId: community.id,
    role: "PARTICIPANT",
    status: "ACTIVE",
    userId: viewerId,
  });
  await tables.CommunityChatMessages.where({ id: message.id }).updateFirst({
    payload: communityStickerPayload(crypto.randomUUID()),
  });
  expect((await save("community", message.id)).status).toBe(404);
  await expectNoCopy();
  await tables.CommunityChatMessages.where({ id: message.id }).updateFirst({
    payload: communityStickerPayload(mediaId),
  });
  expect((await save("community", message.id)).status).toBe(201);
  await expectSavedCopy(mediaId);
});

test("returns an empty library state with private caching, and rejects malformed lookups", async () => {
  const response = await lookup();
  expect(await response.json()).toEqual({ item: null });
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(
    (await GET(new Request("http://localhost/api/stickers/membership"))).status
  ).toBe(400);
  await expectNoCopy();
});

test("matches and reuses the viewer's saved sticker through delivery provenance", async () => {
  const [original] = await seedLibrary(1, 1);
  const saved = await tables.UserStickers.where({ mediaId: original }).first();
  await tables.UserStickers.where({ id: saved?.id }).updateFirst({
    favorite: true,
  });
  await tables.PostMedia.where({ id: mediaId }).updateFirst({
    techMetadata: { stickerOriginMediaId: original },
  });
  const item = { favorite: true, id: saved?.id };
  expect(await (await lookup()).json()).toEqual({ item });
  expect(await (await save()).json()).toEqual({
    item,
    saved: true,
    stickerId: saved?.id,
  });
  expect(await copiedObjects()).toEqual([]);
  expect(await viewerMedia()).toHaveLength(1);
});
