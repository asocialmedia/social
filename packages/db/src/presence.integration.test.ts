import { afterAll, beforeEach, describe, expect, test } from "bun:test";

import {
  getIdleUsers,
  getOnlineUsers,
  markUserOnline,
  PRESENCE_ONLINE_SET,
  PRESENCE_PREFIX,
  PRESENCE_SEEN_PREFIX,
  PRESENCE_SEEN_SET,
  redis,
} from "@asm/db";

beforeEach(async () => {
  await redis.del(
    PRESENCE_ONLINE_SET,
    PRESENCE_SEEN_SET,
    `${PRESENCE_PREFIX}u1`,
    `${PRESENCE_SEEN_PREFIX}u1`,
    `${PRESENCE_SEEN_PREFIX}u2`
  );
});

afterAll(() => redis.disconnect());

describe("presence", () => {
  test("markUserOnline stamps both keys with timeouts and updates both indexes", async () => {
    await markUserOnline("u1");

    expect(await redis.ttl(`${PRESENCE_PREFIX}u1`)).toBeGreaterThan(0);
    expect(await redis.ttl(`${PRESENCE_SEEN_PREFIX}u1`)).toBeGreaterThan(0);
    expect(await redis.smembers(PRESENCE_ONLINE_SET)).toEqual(["u1"]);
    expect(await redis.smembers(PRESENCE_SEEN_SET)).toEqual(["u1"]);
  });

  test("getOnlineUsers returns users with a live key and prunes stale members", async () => {
    await redis.set(`${PRESENCE_PREFIX}u1`, String(Date.now()));
    await redis.sadd(PRESENCE_ONLINE_SET, "u1", "u2");

    expect(await getOnlineUsers()).toEqual(["u1"]);
    expect(await redis.smembers(PRESENCE_ONLINE_SET)).toEqual(["u1"]);
  });

  test("getIdleUsers returns seen users who are offline and prunes stale members", async () => {
    await markUserOnline("u1");
    await redis.set(`${PRESENCE_SEEN_PREFIX}u2`, String(Date.now()));
    await redis.sadd(PRESENCE_SEEN_SET, "u2", "u3");

    expect(await getIdleUsers(["u1"])).toEqual(["u2"]);
    expect(await redis.sismember(PRESENCE_SEEN_SET, "u3")).toBe(0);
  });
});
