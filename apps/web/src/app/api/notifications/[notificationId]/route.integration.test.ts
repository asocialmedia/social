import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis, unreadNotificationCache } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Notification dismiss tests");
let viewer: string | null;
let owner: string;
let other: string;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { DELETE } = await import("./route");

beforeEach(async () => {
  [owner, other] = await Promise.all([users.create(), users.create()]);
  viewer = owner;
});
afterEach(async () => {
  await Promise.all([
    unreadNotificationCache.reset(owner),
    unreadNotificationCache.reset(other),
  ]);
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

const notifications = prisma.orm.public.Notifications;
const create = (recipientId = owner) =>
  notifications.create({ _type: "FOLLOW", issuerId: other, recipientId });
const dismiss = (notificationId: string) =>
  DELETE(new Request("http://localhost/api/notifications"), {
    params: Promise.resolve({ notificationId }),
  });

test("an unauthenticated dismissal cannot delete a row", async () => {
  const row = await create();
  viewer = null;
  const result = await dismiss(row.id);
  expect(result.status).toBe(401);
  expect(await notifications.first({ id: row.id })).toBeDefined();
});

test.each([1, 2])(
  "deletes %i owned notifications and resets only the recipient's Redis cache",
  async (count) => {
    const owned = await Promise.all(
      Array.from({ length: count }, () => create())
    );
    const foreign = await create(other);
    await Promise.all([
      unreadNotificationCache.increment(owner, count),
      unreadNotificationCache.increment(other),
    ]);
    const result = await dismiss(
      [...owned.map(({ id }) => id), foreign.id]
        .slice(0, count === 1 ? 1 : undefined)
        .join(", ")
    );
    expect(result.status).toBe(200);
    expect(
      await Promise.all(owned.map(({ id }) => notifications.first({ id })))
    ).toEqual(Array.from({ length: count }).fill(null));
    expect(await notifications.first({ id: foreign.id })).not.toBeNull();
    expect(await unreadNotificationCache.get(owner)).toBeNull();
    expect(await unreadNotificationCache.get(other)).toBe(1);
  }
);

test("unknown and foreign notification IDs both return 404", async () => {
  const foreign = await create(other);
  const [unknown, forbidden] = await Promise.all([
    dismiss(crypto.randomUUID()),
    dismiss(foreign.id),
  ]);
  expect(unknown.status).toBe(404);
  expect(forbidden.status).toBe(404);
  expect(await notifications.first({ id: foreign.id })).not.toBeNull();
});
