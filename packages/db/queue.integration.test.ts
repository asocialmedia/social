import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";

import { unreadMessageCache, unreadNotificationCache } from "./queue";
import { redis } from "./src/redis";

let firstUser: string;
let secondUser: string;
let notification: string;

afterAll(() => redis.disconnect());

beforeEach(() => {
  firstUser = crypto.randomUUID();
  secondUser = crypto.randomUUID();
  notification = crypto.randomUUID();
});

afterEach(async () => {
  await redis.del(
    `unread:notif:${firstUser}`,
    `unread:notif:event:${notification}`,
    `unread:messages:${firstUser}`,
    `unread:messages:${secondUser}`
  );
});

describe("unreadNotificationCache", () => {
  test("increments and reads a notification counter", async () => {
    expect(await unreadNotificationCache.increment(firstUser, 3)).toBe(3);
    expect(await unreadNotificationCache.get(firstUser)).toBe(3);
  });

  test("concurrent retries increment a notification only once", async () => {
    const counts = await Promise.all([
      unreadNotificationCache.incrementOnce(firstUser, notification),
      unreadNotificationCache.incrementOnce(firstUser, notification),
    ]);

    expect(counts).toEqual([1, 1]);
    expect(await unreadNotificationCache.get(firstUser)).toBe(1);
    expect(
      await redis.ttl(`unread:notif:event:${notification}`)
    ).toBeGreaterThan(0);
  });

  test("clamps decrements to zero and removes empty keys", async () => {
    await unreadNotificationCache.increment(firstUser, 2);
    expect(await unreadNotificationCache.decrement(firstUser)).toBe(1);
    expect(await unreadNotificationCache.decrement(firstUser, 5)).toBe(0);
    expect(await unreadNotificationCache.get(firstUser)).toBeNull();
  });

  test("reset clears a populated counter", async () => {
    await unreadNotificationCache.increment(firstUser);
    await unreadNotificationCache.reset(firstUser);
    expect(await unreadNotificationCache.get(firstUser)).toBeNull();
  });
});

describe("unreadMessageCache", () => {
  test("tracks message and notification counts independently", async () => {
    await unreadNotificationCache.increment(firstUser);
    expect(await unreadMessageCache.increment(firstUser, 2)).toBe(2);
    expect(await unreadMessageCache.get(firstUser)).toBe(2);
    expect(await unreadNotificationCache.get(firstUser)).toBe(1);
  });

  test("clamps decrements to zero and removes empty keys", async () => {
    await unreadMessageCache.increment(firstUser, 2);
    expect(await unreadMessageCache.decrement(firstUser)).toBe(1);
    expect(await unreadMessageCache.decrement(firstUser, 5)).toBe(0);
    expect(await unreadMessageCache.get(firstUser)).toBeNull();
  });

  test("reset and resetMany clear the selected counters", async () => {
    await unreadMessageCache.incrementMany([firstUser, secondUser, firstUser]);
    expect(await unreadMessageCache.get(firstUser)).toBe(1);
    expect(await unreadMessageCache.get(secondUser)).toBe(1);

    await unreadMessageCache.reset(firstUser);
    expect(await unreadMessageCache.get(firstUser)).toBeNull();
    expect(await unreadMessageCache.get(secondUser)).toBe(1);

    await unreadMessageCache.resetMany([]);
    expect(await unreadMessageCache.get(secondUser)).toBe(1);

    await unreadMessageCache.increment(firstUser);
    await unreadMessageCache.resetMany([firstUser, secondUser, firstUser]);
    expect(await unreadMessageCache.get(firstUser)).toBeNull();
    expect(await unreadMessageCache.get(secondUser)).toBeNull();
  });
});
