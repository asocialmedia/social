import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";

import {
  ASMOB_BUCKET,
  EARLY_AURA_THRESHOLD,
  POST_VIEWS_KEY_PREFIX,
  POST_VIEWS_SET,
  SHITPOSTER_THRESHOLD,
  SYSTEM_MODERATION_USER_ID,
  asmobClient,
  closePrisma,
  deleteObject,
  isEarlyBadgeWindowOpen,
  prisma,
  redis,
  toPrismaDateTime,
  unreadNotificationCache,
} from "@asm/db";
import { HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { SQL } from "bun";

import {
  processBadgeSweep,
  processExpiredTokens,
  processExpiredUsernameAliases,
  processInactiveUsersSweep,
  processMediaCleanup,
  processNotificationCreated,
  processNotificationDeleted,
  processPostDeleted,
  processPublishedNotificationCleanup,
  processPublishedNotificationsSweep,
  processShitposterCheck,
} from "./jobs";
import { resolveLogger } from "./log";
import type { WorkerLogger } from "./log";

const users = new Set<string>();
const objects = new Set<string>();
const redisKeys = new Set<string>();
const day = 86_400_000;
const sqlFile = (name: string) => `${import.meta.dir}/fixtures/${name}.sql`;

async function account(
  fields: {
    aura?: number;
    badges?: string[];
    createdAt?: Temporal.PlainDateTime;
    emailVerified?: boolean;
  } = {},
  id: string = crypto.randomUUID()
) {
  const row = await prisma.orm.public.Users.create({
    displayName: id,
    id,
    username: id,
    ...fields,
  });
  users.add(id);
  return row.id;
}

async function putObject() {
  const key = `worker-integration/${crypto.randomUUID()}.jpg`;
  objects.add(key);
  await asmobClient.send(
    new PutObjectCommand({
      Body: "media fixture",
      Bucket: ASMOB_BUCKET,
      Key: key,
    })
  );
  return key;
}

function headObject(key: string) {
  return asmobClient.send(
    new HeadObjectCommand({ Bucket: ASMOB_BUCKET, Key: key })
  );
}

async function createMedia(userId: string, postId?: string) {
  const [key, thumbnailKey] = await Promise.all([putObject(), putObject()]);
  return await prisma.orm.public.PostMedia.create({
    _type: "IMAGE",
    key,
    mimeType: "image/jpeg",
    postId,
    size: 13,
    status: "READY",
    thumbnailKey,
    url: "https://example.test/fixture.jpg",
    userId,
  });
}

beforeAll(() => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error("Run worker job tests with bun run test --integration.");
  }
});

afterEach(async () => {
  await Promise.all([...objects].map(deleteObject));
  objects.clear();
  if (redisKeys.size > 0) {
    await redis.del(...redisKeys);
    redisKeys.clear();
  }
  if (users.size > 0) {
    await prisma.orm.public.Users.where((user) =>
      user.id.in([...users])
    ).deleteAndCount();
    users.clear();
  }
});

afterAll(async () => {
  redis.disconnect();
  asmobClient.destroy();
  await closePrisma();
});

test("post deletion removes recorded media, derivatives and Redis view state", async () => {
  const userId = await account();
  const post = await prisma.orm.public.Posts.create({
    content: "Media fixture",
    userId,
  });
  const media = await createMedia(userId, post.id);
  const derivative = await putObject();
  await prisma.orm.public.PostMediaDerivatives.create({
    key: derivative,
    kind: "poster",
    mediaId: media.id,
    mimeType: "image/jpeg",
    pipelineVersion: "integration",
  });
  const viewKey = `${POST_VIEWS_KEY_PREFIX}${post.id}`;
  redisKeys.add(viewKey);
  await redis.sadd(POST_VIEWS_SET, post.id);
  await redis.set(viewKey, "12");

  try {
    await processPostDeleted({ mediaIds: [media.id], postId: post.id });
    expect(
      await prisma.orm.public.PostMedia.where({ id: media.id }).first()
    ).toBeNull();
    expect(await redis.sismember(POST_VIEWS_SET, post.id)).toBe(0);
    expect(await redis.get(viewKey)).toBeNull();
    for (const key of [media.key, media.thumbnailKey ?? "", derivative]) {
      // oxlint-disable-next-line no-await-in-loop -- Check every object the job was responsible for.
      await expect(headObject(key)).rejects.toMatchObject({
        $metadata: { httpStatusCode: 404 },
      });
    }
  } finally {
    await redis.srem(POST_VIEWS_SET, post.id);
  }
});

test("orphan cleanup deletes only unattached media and its objects", async () => {
  const userId = await account();
  const post = await prisma.orm.public.Posts.create({
    content: "Attached media",
    userId,
  });
  const [orphan, attached] = await Promise.all([
    createMedia(userId),
    createMedia(userId, post.id),
  ]);
  await processMediaCleanup({ mediaId: orphan.id });
  await processMediaCleanup({ mediaId: attached.id });
  expect(
    await prisma.orm.public.PostMedia.where({ id: orphan.id }).first()
  ).toBeNull();
  expect(
    await prisma.orm.public.PostMedia.where({ id: attached.id }).first()
  ).not.toBeNull();
  await expect(headObject(orphan.key)).rejects.toMatchObject({
    $metadata: { httpStatusCode: 404 },
  });
  await expect(headObject(orphan.thumbnailKey ?? "")).rejects.toMatchObject({
    $metadata: { httpStatusCode: 404 },
  });
  expect(await headObject(attached.key)).toMatchObject({ ContentLength: 13 });
});

test("inactive-user sweep deletes only old unverified accounts and reports real PostgreSQL restrictions", async () => {
  const createdAt = toPrismaDateTime(new Date(Date.now() - 31 * day));
  const [expired, retained, recent, verified] = await Promise.all([
    account({ createdAt }),
    account({ createdAt }),
    account(),
    account({ createdAt, emailVerified: true }),
  ]);
  await using sql = new SQL(process.env.DATABASE_URL ?? "");
  const info: unknown[] = [];
  const debug: unknown[] = [];
  const log: WorkerLogger = {
    ...resolveLogger(),
    debug: (fields, message) => {
      debug.push({ fields, message });
    },
    info: (fields, message) => {
      info.push({ fields, message });
    },
  };

  await sql.file(sqlFile("restrict-user"));
  try {
    await sql.file(sqlFile("retain-user"), [retained]);
    expect(await processInactiveUsersSweep(log)).toBe(1);
    expect(
      await prisma.orm.public.Users.where({ id: expired }).first()
    ).toBeNull();
    const survivors = await prisma.orm.public.Users.select("id")
      .where((user) => user.id.in([retained, recent, verified]))
      .all();
    expect(survivors.map(({ id }) => id).toSorted()).toEqual(
      [retained, recent, verified].toSorted()
    );
    expect(info).toEqual([
      {
        fields: { deleted: 1, retained: 1 },
        message: "inactive user sweep finished",
      },
    ]);
    expect(debug).toContainEqual({
      fields: { constraint: "foreign_key", userId: retained },
      message:
        "inactive user retained because related records restrict deletion",
    });
  } finally {
    await sql.file(sqlFile("drop-restriction"));
  }
});

test("expiration sweeps delete only expired tokens and aliases", async () => {
  const userId = await account();
  const expired = toPrismaDateTime(new Date(Date.now() - day));
  const active = toPrismaDateTime(new Date(Date.now() + day));
  const [oldToken, liveToken, oldAlias, liveAlias] = await Promise.all([
    prisma.orm.public.PasswordResetTokens.create({
      expiresAt: expired,
      token: crypto.randomUUID(),
      userId,
    }),
    prisma.orm.public.PasswordResetTokens.create({
      expiresAt: active,
      token: crypto.randomUUID(),
      userId,
    }),
    prisma.orm.public.UsernameAliases.create({
      expiresAt: expired,
      userId,
      username: crypto.randomUUID(),
    }),
    prisma.orm.public.UsernameAliases.create({
      expiresAt: active,
      userId,
      username: crypto.randomUUID(),
    }),
  ]);
  const tokenSweep = await processExpiredTokens();
  const aliasSweep = await processExpiredUsernameAliases();
  expect(tokenSweep.count).toBeGreaterThanOrEqual(1);
  expect(aliasSweep.count).toBeGreaterThanOrEqual(1);
  expect(
    await prisma.orm.public.PasswordResetTokens.where({
      id: oldToken.id,
    }).first()
  ).toBeNull();
  expect(
    await prisma.orm.public.PasswordResetTokens.where({
      id: liveToken.id,
    }).first()
  ).not.toBeNull();
  expect(
    await prisma.orm.public.UsernameAliases.where({ id: oldAlias.id }).first()
  ).toBeNull();
  expect(
    await prisma.orm.public.UsernameAliases.where({ id: liveAlias.id }).first()
  ).not.toBeNull();
});

test("notification jobs deduplicate redelivery in Redis and decrement unread counts", async () => {
  const recipientId = await account();
  const notificationId = crypto.randomUUID();
  const issuerId = await account();
  await prisma.orm.public.Notifications.create({
    id: notificationId,
    issuerId,
    recipientId,
    _type: "FOLLOW",
  });
  redisKeys.add(`unread:notif:${recipientId}`);
  redisKeys.add(`unread:notif:event:${notificationId}`);
  await processNotificationCreated({ notificationId, recipientId });
  await processNotificationCreated({ notificationId, recipientId });
  expect(await unreadNotificationCache.get(recipientId)).toBe(1);
  await processNotificationCreated({ recipientId });
  expect(await unreadNotificationCache.get(recipientId)).toBe(2);
  await processNotificationDeleted({ recipientId });
  expect(await unreadNotificationCache.get(recipientId)).toBe(1);
});

test("publishing cleanup jobs delete expired rows and decrement Redis once per row", async () => {
  const [recipientId, system] = await Promise.all([
    account(),
    prisma.orm.public.Users.where({ id: SYSTEM_MODERATION_USER_ID }).first(),
  ]);
  const issuerId = system?.id ?? (await account({}, SYSTEM_MODERATION_USER_ID));
  redisKeys.add(`unread:notif:${recipientId}`);
  const createdAt = toPrismaDateTime(new Date(Date.now() - day));
  const [single, swept, retained] = await Promise.all([
    prisma.orm.public.Notifications.create({
      _type: "PUBLISHED",
      createdAt,
      issuerId,
      recipientId,
    }),
    prisma.orm.public.Notifications.create({
      _type: "PUBLISHED",
      createdAt,
      issuerId,
      recipientId,
    }),
    prisma.orm.public.Notifications.create({
      _type: "PUBLISHED",
      issuerId,
      recipientId,
    }),
  ]);
  await unreadNotificationCache.increment(recipientId, 3);
  expect(
    await processPublishedNotificationCleanup({ notificationId: single.id })
  ).toBe(true);
  expect(
    await processPublishedNotificationCleanup({ notificationId: single.id })
  ).toBe(false);
  const sweptNotifications = await processPublishedNotificationsSweep();
  expect(sweptNotifications.deletedCount).toBeGreaterThanOrEqual(1);
  expect(
    await prisma.orm.public.Notifications.where({ id: swept.id }).first()
  ).toBeNull();
  expect(
    await prisma.orm.public.Notifications.where({ id: retained.id }).first()
  ).not.toBeNull();
  expect(await unreadNotificationCache.get(recipientId)).toBe(1);
});

test("badge jobs persist qualified posting and early badges and reconcile the trending cohort", async () => {
  const [qualified, ineligible] = await Promise.all([
    account({ aura: EARLY_AURA_THRESHOLD }),
    account(),
  ]);
  await prisma.orm.public.Posts.createAll(
    Array.from({ length: SHITPOSTER_THRESHOLD }, () => ({
      content: "Badge job fixture",
      userId: qualified,
    }))
  );
  expect(await processShitposterCheck({ userId: ineligible })).toBe(false);
  expect(await processShitposterCheck({ userId: qualified })).toBe(true);
  expect(await processShitposterCheck({ userId: qualified })).toBe(false);
  const sweep = await processBadgeSweep();
  expect(sweep.trendingGranted).toBeGreaterThan(0);
  const user = await prisma.orm.public.Users.select("badges")
    .where({ id: qualified })
    .first();
  expect(user?.badges).toContain("shitposter");
  expect(user?.badges).toContain("trending");
  if (isEarlyBadgeWindowOpen()) {
    expect(user?.badges).toContain("early");
  }
  expect(await processBadgeSweep()).toEqual({
    earlyGranted: 0,
    trendingGranted: 0,
    trendingRevoked: 0,
  });
});
