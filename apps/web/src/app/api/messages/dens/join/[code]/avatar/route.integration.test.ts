// oxlint-disable unicorn/no-await-expression-member -- Assert response fields directly for route outcomes.
import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  DEN_LIMITS,
  generateDenShortCode,
  generateInviteCode,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";
import { PutObjectCommand } from "@aws-sdk/client-s3";

import { ASMOB_BUCKET, asmobClient } from "@/lib/media/object-storage";
import { DEN_JOIN_PREVIEW_RATE_LIMIT } from "@/lib/messages/den-rate-limit";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run den avatar tests with bun run test --integration.");
}

let viewer: string | null;
let denId: string;
let mediaId: string;
let code: string;
let shortCode: string;
let publishedKey: string;
let otherDenId: string | undefined;
const userIds = new Set<string>();
const prefix = `den-avatar-${crypto.randomUUID()}`;
const avatar = "published avatar fixture";

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { GET } = await import("./route");

function request(inviteCode = code) {
  return GET(
    new Request(`http://localhost/api/messages/dens/join/${inviteCode}/avatar`),
    {
      params: Promise.resolve({ code: inviteCode }),
    }
  );
}

beforeEach(async () => {
  denId = crypto.randomUUID();
  mediaId = crypto.randomUUID();
  viewer = `${prefix}-${denId}`;
  userIds.add(viewer);
  code = generateInviteCode();
  shortCode = generateDenShortCode();
  publishedKey = `dens/${denId}/published.png`;
  await prisma.orm.public.Users.create({
    displayName: "Den avatar viewer",
    email: `${viewer}@example.test`,
    id: viewer,
    username: viewer,
  });
  await prisma.orm.public.MessageConversations.create({
    _type: "DEN",
    id: denId,
    inviteCode: code,
    inviteShortCode: shortCode,
    name: "Game night",
    ownerId: viewer,
  });
  await prisma.orm.public.PostMedia.create({
    _type: "IMAGE",
    id: mediaId,
    key: `dens/${denId}/original.png`,
    messageConversationId: denId,
    mimeType: "image/png",
    publishedKey,
    status: "READY",
    url: "",
  });
  await prisma.orm.public.MessageConversations.where({ id: denId }).updateFirst(
    {
      avatarMediaId: mediaId,
    }
  );
  await asmobClient.send(
    new PutObjectCommand({
      Body: avatar,
      Bucket: ASMOB_BUCKET,
      Key: publishedKey,
    })
  );
});

afterEach(async () => {
  const denIds = otherDenId ? [denId, otherDenId] : [denId];
  await prisma.orm.public.MessageConversations.where((row) =>
    row.id.in(denIds)
  ).deleteAndCount();
  await prisma.orm.public.PostMedia.where({ id: mediaId }).deleteAndCount();
  await prisma.orm.public.Users.where((row) =>
    row.id.in([...userIds])
  ).deleteAndCount();
  otherDenId = undefined;
  userIds.clear();
});

afterAll(async () => {
  asmobClient.destroy();
  redis.disconnect();
  await closePrisma();
});

async function expectAvatar(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const { avatarUrl } = await response.json();
  const url = new URL(avatarUrl);
  expect(url.pathname).toBe(`/${ASMOB_BUCKET}/${publishedKey}`);
  expect(url.searchParams.get("X-Amz-Expires")).toBe("3600");
  const object = await fetch(url);
  expect(object.status).toBe(200);
  expect(await object.text()).toBe(avatar);
}

test("a live joinable code signs the published object for a short time without caching the response", async () => {
  await expectAvatar(await request());
});

test("a den with no image returns a null avatar", async () => {
  await prisma.orm.public.MessageConversations.where({ id: denId }).updateFirst(
    {
      avatarMediaId: null,
    }
  );
  const response = await request();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ avatarUrl: null });
});

test("retired and unknown codes are refused with identical responses", async () => {
  await prisma.orm.public.MessageConversationInviteCodes.create({
    code,
    conversationId: denId,
    retiredAt: toPrismaDateTime(new Date()),
  });
  await prisma.orm.public.MessageConversations.where({ id: denId }).updateFirst(
    {
      inviteCode: null,
    }
  );
  const retired = await request();
  const unknown = await request(generateInviteCode());
  expect(retired.status).toBe(404);
  expect(unknown.status).toBe(404);
  expect(await retired.text()).toBe(await unknown.text());
});

test("a full den serves current members and refuses outsiders and departed members", async () => {
  const fillerIds = Array.from(
    { length: DEN_LIMITS.membersMax },
    (_, index) => `${prefix}-filler-${index}`
  );
  for (const id of fillerIds) {
    userIds.add(id);
  }
  await prisma.orm.public.Users.createAll(
    fillerIds.map((id) => ({
      displayName: "Den avatar filler",
      email: `${id}@example.test`,
      id,
      username: id,
    }))
  );
  await prisma.orm.public.MessageConversationMembers.createAll(
    fillerIds.map((userId) => ({ conversationId: denId, userId }))
  );
  expect((await request()).status).toBe(404);
  const userId = viewer ?? "";
  await prisma.orm.public.MessageConversationMembers.create({
    conversationId: denId,
    userId,
  });
  await expectAvatar(await request());
  await prisma.orm.public.MessageConversationMembers.where({
    conversationId: denId,
    userId,
  }).updateFirst({ leftAt: toPrismaDateTime(new Date()) });
  expect((await request()).status).toBe(404);
});

test("an avatar bound to another conversation is refused", async () => {
  const other = await prisma.orm.public.MessageConversations.create({
    _type: "DEN",
  });
  otherDenId = other.id;
  await prisma.orm.public.PostMedia.where({ id: mediaId }).updateFirst({
    messageConversationId: other.id,
  });
  expect((await request()).status).toBe(404);
});

test("a quarantined object is refused", async () => {
  await prisma.orm.public.PostMedia.where({ id: mediaId }).updateFirst({
    status: "REJECTED",
  });
  expect((await request()).status).toBe(404);
});

test("a media row without an object key is refused", async () => {
  await prisma.orm.public.PostMedia.where({ id: mediaId }).updateFirst({
    key: "",
    publishedKey: null,
  });
  expect((await request()).status).toBe(404);
});

test("the avatar spends the join preview budget and throttling precedes invite lookup", async () => {
  const { bucket, limit, windowSeconds } = DEN_JOIN_PREVIEW_RATE_LIMIT;
  const window = Math.floor(Date.now() / 1000 / windowSeconds);
  const key = `ratelimit:${bucket}:u:${viewer}:${window}`;
  expect((await request()).status).toBe(200);
  expect(await redis.get(key)).toBe("1");
  await redis.set(key, limit, "EX", windowSeconds);
  expect((await request(generateInviteCode())).status).toBe(429);
});

test("a signed-out reader can see a link avatar but a short code is refused like an unknown code", async () => {
  viewer = null;
  await expectAvatar(await request());
  const dead = await request(generateInviteCode());
  const gated = await request(shortCode);
  expect(gated.status).toBe(404);
  expect(await gated.text()).toBe(await dead.text());
});

test("a signed-in reader can use a short code", async () => {
  await expectAvatar(await request(shortCode));
});
