import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";

import { unreadNotificationCache } from "../../queue";
import prisma, { closePrisma, toPrismaDateTime } from "../prisma";
import { redis } from "../redis";
import { SYSTEM_MODERATION_USER_ID } from "../users/reserved-usernames";
import {
  cleanupExpiredPublishedNotifications,
  cleanupSinglePublishedNotification,
} from "./cleanup";

const fixtureUsers = new Set<string>();
const now = new Date("2026-01-01T12:00:00.000Z");
const minute = 60_000;
let createdSystem = false;

async function createUser(id: string = crypto.randomUUID()) {
  fixtureUsers.add(id);
  await prisma.orm.public.Users.create({ displayName: id, id, username: id });
  return id;
}

async function publish(
  recipientId: string,
  age: number,
  options: {
    _type?: "PUBLISHED" | "MODERATION" | "TRANSCRIPTION";
    issuerId?: string;
    read?: boolean;
  } = {}
) {
  const notification = await prisma.orm.public.Notifications.create({
    _type: "PUBLISHED",
    createdAt: toPrismaDateTime(new Date(now.getTime() - age)),
    issuerId: SYSTEM_MODERATION_USER_ID,
    recipientId,
    ...options,
  });
  return notification.id;
}

beforeAll(async () => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error(
      "Run notification cleanup tests with bun run test --integration."
    );
  }
  const system = await prisma.orm.public.Users.where({
    id: SYSTEM_MODERATION_USER_ID,
  }).first();
  if (!system) {
    await createUser(SYSTEM_MODERATION_USER_ID);
    fixtureUsers.delete(SYSTEM_MODERATION_USER_ID);
    createdSystem = true;
  }
});

afterEach(async () => {
  const ids = [...fixtureUsers];
  fixtureUsers.clear();
  if (ids.length) {
    await prisma.orm.public.Users.where((user) =>
      user.id.in(ids)
    ).deleteAndCount();
    await Promise.all(ids.map((id) => unreadNotificationCache.reset(id)));
  }
});

afterAll(async () => {
  redis.disconnect();
  try {
    if (createdSystem) {
      await prisma.orm.public.Users.where({
        id: SYSTEM_MODERATION_USER_ID,
      }).deleteAndCount();
    }
  } finally {
    await closePrisma();
  }
});

test("batch cleanup applies the age, type, and issuer filters and decrements unread counts per recipient", async () => {
  const [first, second, otherIssuer] = await Promise.all([
    createUser(),
    createUser(),
    createUser(),
  ]);
  const eligible = await Promise.all([
    publish(first, 30 * minute),
    publish(first, 29 * minute),
    publish(first, 25 * minute, { read: true }),
    publish(second, 20 * minute),
  ]);
  const retained = await Promise.all([
    publish(first, 14 * minute),
    publish(first, 25 * minute, { _type: "MODERATION" }),
    publish(first, 25 * minute, { _type: "TRANSCRIPTION" }),
    publish(second, 25 * minute, { issuerId: otherIssuer }),
  ]);
  await Promise.all([
    unreadNotificationCache.increment(first, 10),
    unreadNotificationCache.increment(second, 6),
  ]);

  expect(
    await cleanupExpiredPublishedNotifications({ batchSize: 2, now })
  ).toEqual({ batchesProcessed: 3, deletedCount: 4 });
  expect(
    await prisma.orm.public.Notifications.where((notification) =>
      notification.id.in(eligible)
    ).all()
  ).toEqual([]);
  expect(
    await prisma.orm.public.Notifications.where((notification) =>
      notification.id.in(retained)
    ).all()
  ).toHaveLength(4);
  expect(await unreadNotificationCache.get(first)).toBe(8);
  expect(await unreadNotificationCache.get(second)).toBe(5);
});

test("batch cleanup throttles full batches and honors maximum batches and a custom cutoff", async () => {
  const recipient = await createUser();
  const [oldest, older, retained] = await Promise.all([
    publish(recipient, 40 * minute),
    publish(recipient, 35 * minute),
    publish(recipient, 25 * minute),
  ]);
  const started = performance.now();
  expect(
    await cleanupExpiredPublishedNotifications({
      ageMs: 30 * minute,
      batchDelayMs: 40,
      batchSize: 1,
      maxBatches: 1,
      now,
    })
  ).toEqual({ batchesProcessed: 1, deletedCount: 1 });
  expect(performance.now() - started).toBeGreaterThanOrEqual(35);
  expect(
    await prisma.orm.public.Notifications.where({ id: oldest }).first()
  ).toBeNull();
  expect(
    await prisma.orm.public.Notifications.where({ id: older }).first()
  ).not.toBeNull();
  expect(
    await cleanupExpiredPublishedNotifications({ ageMs: 30 * minute, now })
  ).toEqual({ batchesProcessed: 1, deletedCount: 1 });
  expect(
    await prisma.orm.public.Notifications.where({ id: retained }).first()
  ).not.toBeNull();
});

test("single cleanup handles exact cutoffs, clock-skew leeway, read status, and idempotent deletion", async () => {
  const recipient = await createUser();
  const [atCutoff, withinLeeway, tooYoung] = await Promise.all([
    publish(recipient, 15 * minute),
    publish(recipient, 15 * minute - 5000, { read: true }),
    publish(recipient, 15 * minute - 5001),
  ]);
  await unreadNotificationCache.increment(recipient, 5);

  expect(await cleanupSinglePublishedNotification(atCutoff, { now })).toBe(
    true
  );
  expect(await unreadNotificationCache.get(recipient)).toBe(4);
  expect(await cleanupSinglePublishedNotification(atCutoff, { now })).toBe(
    false
  );
  expect(await cleanupSinglePublishedNotification(withinLeeway, { now })).toBe(
    true
  );
  expect(await unreadNotificationCache.get(recipient)).toBe(4);
  expect(await cleanupSinglePublishedNotification(tooYoung, { now })).toBe(
    false
  );
  expect(
    await prisma.orm.public.Notifications.where({ id: tooYoung }).first()
  ).not.toBeNull();
});

test("single cleanup leaves notifications from other issuers and other notification types intact", async () => {
  const [recipient, otherIssuer] = await Promise.all([
    createUser(),
    createUser(),
  ]);
  const older = 40 * minute;
  const retained = await Promise.all([
    publish(recipient, older, { _type: "MODERATION" }),
    publish(recipient, older, { _type: "TRANSCRIPTION" }),
    publish(recipient, older, { issuerId: otherIssuer }),
  ]);
  const results = await Promise.all(
    retained.map((id) => cleanupSinglePublishedNotification(id, { now }))
  );
  expect(results).toEqual([false, false, false]);
  expect(
    await prisma.orm.public.Notifications.where((notification) =>
      notification.id.in(retained)
    ).all()
  ).toHaveLength(3);
});

test("two cleanup requests only delete and decrement the unread count once", async () => {
  const recipient = await createUser();
  const notification = await publish(recipient, 30 * minute);
  await unreadNotificationCache.increment(recipient, 5);

  const results = await Promise.all([
    cleanupSinglePublishedNotification(notification, { now }),
    cleanupSinglePublishedNotification(notification, { now }),
  ]);
  expect(results).toEqual(expect.arrayContaining([true, false]));
  expect(await unreadNotificationCache.get(recipient)).toBe(4);
});
