import { beforeEach, expect, mock, test } from "bun:test";

import { DeleteObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";

const writes: (DeleteObjectCommand | PutObjectCommand)[] = [];
const createMedia = mock(() => Promise.resolve());
const createVariant = mock(() => Promise.resolve());
const lookup = mock(() => Promise.resolve(null));
let previous: {
  id: string;
  status: string;
  techMetadata: { communityRoomId: string; stickerId: string };
} | null = null;
let failThumb = false;
let blocked = false;
function selectRow(row: unknown) {
  return {
    select: () => ({ where: () => ({ first: () => Promise.resolve(row) }) }),
  };
}
const orm = {
  public: {
    MessageConversations: selectRow({ _type: "DM", id: "dm" }),
    MessageConversationMembers: selectRow({ userId: "member" }),
    MessageIncognitoSessions: {
      where: () => ({ where: () => ({ first: () => Promise.resolve(null) }) }),
    },
    PostMedia: {
      select: () => ({
        where: () => ({ first: () => Promise.resolve(previous) }),
        create: createMedia,
      }),
      where: () => ({ first: () => Promise.resolve(previous) }),
      create: createMedia,
    },
    PostMediaDerivatives: { create: createVariant },
    UserStickers: { where: () => ({ first: lookup }) },
  },
};

mock.module("@asm/db", () => ({
  and: mock(),
  toPrismaDateTime: mock(),
  consumeRateLimit: () => Promise.resolve({ allowed: true }),
  prisma: {
    orm,
    transaction: (run: (tx: { orm: typeof orm }) => Promise<void>) =>
      run({ orm }),
  },
  redis: { get: () => Promise.resolve(null), incrby: () => Promise.resolve() },
  scheduleMediaCleanup: () => Promise.resolve(),
}));
mock.module("./object-storage", () => ({
  ASMOB_BUCKET: "test",
  asmobClient: {
    send: (command: DeleteObjectCommand | PutObjectCommand) => {
      writes.push(command);
      if (failThumb && command.input.Key?.endsWith("thumb.webp")) {
        return Promise.reject(new Error("write failed"));
      }
      return Promise.resolve();
    },
  },
}));
mock.module("./sticker-library", () => ({ stickerOriginMediaId: mock() }));
mock.module("@/lib/auth/read-viewer", () => ({
  readViewer: () => Promise.resolve({ id: "viewer" }),
}));
mock.module("@/lib/media/media-pipeline", () => ({
  MEDIA_LIMITS: { maxUserStorageBytes: 1_000_000 },
}));
mock.module("@/lib/messages/server", () => ({
  areBlocked: () => Promise.resolve(blocked),
}));
const { POST } =
  await import("@/app/api/messages/conversations/[id]/sticker-deliveries/route");
const { prepareCommunitySticker } =
  await import("./community-sticker-delivery");
const input = {
  userId: "viewer",
  roomId: "room",
  operationId: "operation",
  stickerId: "zeph:01-wave",
};
beforeEach(() => {
  writes.length = 0;
  previous = null;
  blocked = false;
  failThumb = false;
  createMedia.mockClear();
  createVariant.mockClear();
  lookup.mockClear();
});

test("a Zeph send writes private full and thumb copies without creating a user sticker", async () => {
  const id = await prepareCommunitySticker(input);
  expect(lookup).not.toHaveBeenCalled();
  expect(writes.map((command) => command.input.Key)).toEqual(
    ["full", "thumb"].map(
      (variant) => `community-stickers/viewer/${id}/${variant}.webp`
    )
  );
  expect(writes.every((command) => command instanceof PutObjectCommand)).toBe(
    true
  );
  expect(createVariant).toHaveBeenCalledTimes(2);
  expect(createMedia).toHaveBeenCalledWith(
    expect.objectContaining({
      id,
      visibility: "PRIVATE",
      userId: "viewer",
      stickerOperationId: "operation",
      techMetadata: expect.objectContaining({
        communityRoomId: "room",
        stickerOriginMediaId: "zeph:01-wave",
      }),
    })
  );
  previous = {
    id,
    status: "READY",
    techMetadata: { communityRoomId: "room", stickerId: input.stickerId },
  };
  expect(await prepareCommunitySticker(input)).toBe(id);
  await expect(
    prepareCommunitySticker({ ...input, roomId: "other" })
  ).rejects.toThrow("already used");
  await expect(
    prepareCommunitySticker({ ...input, stickerId: "zeph:02-love" })
  ).rejects.toThrow("already used");
  expect(writes).toHaveLength(2);
});

test("a failed thumbnail write deletes the partial full-size object", async () => {
  failThumb = true;
  await expect(prepareCommunitySticker(input)).rejects.toThrow("write failed");
  expect(writes[2]).toBeInstanceOf(DeleteObjectCommand);
  expect(writes[2].input.Key).toBe(writes[0].input.Key);
  expect(createMedia).not.toHaveBeenCalled();
});

test("unknown artwork IDs still require a saved sticker owned by this account", async () => {
  await expect(
    prepareCommunitySticker({ ...input, stickerId: "zeph:../../unknown" })
  ).rejects.toThrow("not found");
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(writes).toHaveLength(0);
});

test("DM delivery checks blocks before writing Zeph media and returns a conversation-bound sticker", async () => {
  const operationId = crypto.randomUUID();
  const send = () =>
    POST(
      new Request("https://example.test/", {
        method: "POST",
        body: JSON.stringify({ operationId, stickerId: input.stickerId }),
      }),
      { params: Promise.resolve({ id: "dm" }) }
    );
  blocked = true;
  const blockedResponse = await send();
  expect(blockedResponse.status).toBe(403);
  expect(writes).toHaveLength(0);
  blocked = false;
  const response = await send();
  expect(response.status).toBe(201);
  const body = await response.json();
  expect(body).toMatchObject({
    animated: false,
    kind: "image",
    width: 512,
    height: 512,
    url: `/api/media/${body.mediaId}/v/sticker-full.webp`,
  });
  expect(createMedia).toHaveBeenCalledWith(
    expect.objectContaining({
      id: body.mediaId,
      visibility: "PRIVATE",
      stickerOperationId: operationId,
      messageConversationId: "dm",
      stickerSource: false,
      messageLifecycleProtected: true,
    })
  );
  expect(writes).toHaveLength(2);
  expect(lookup).not.toHaveBeenCalled();
});
