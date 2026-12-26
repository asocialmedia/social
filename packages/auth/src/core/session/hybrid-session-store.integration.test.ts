import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";

import { closePrisma, prisma, redis, toPrismaDateTime } from "@asm/db";

import { HybridSessionStore } from "./hybrid-session-store";

let store: HybridSessionStore;
let userId: string;

beforeEach(async () => {
  userId = crypto.randomUUID();
  await prisma.orm.public.Users.create({
    displayName: "Hybrid session fixture",
    id: userId,
    username: `session-${userId}`,
  });
  store = new HybridSessionStore();
});

afterEach(async () => {
  store?.destroy();
  if (store) {
    await store.deleteByUserId(userId);
  }
  await prisma.orm.public.Users.where({ id: userId }).deleteAndCount();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function sessionInput(expiresAt = new Date(Date.now() + 60_000)) {
  return { expiresAt, token: crypto.randomUUID(), userId };
}

function sessionKey(token: string) {
  return `session:active:${token}`;
}

function findStoredSession(token: string) {
  return prisma.orm.public.Sessions.where({ token }).first();
}

describe("HybridSessionStore with Redis and PostgreSQL", () => {
  test("creates a durable session and indexes its cached token", async () => {
    const session = await store.create(sessionInput());

    expect(await findStoredSession(session.token)).toMatchObject({
      id: session.id,
      userId,
    });
    expect(await redis.ttl(sessionKey(session.token))).toBeGreaterThan(0);
    expect(await redis.smembers(`user:sessions:${userId}`)).toEqual([
      session.token,
    ]);
  });

  test("a Redis timeout leaves a durable session in PostgreSQL", async () => {
    if (process.env.ASM_TEST_CONTAINERS !== "1") {
      throw new Error("Run outage tests with bun run test --integration.");
    }
    await redis.client("PAUSE", 3500, "ALL");
    const session = await store.create(sessionInput());
    expect(await findStoredSession(session.token)).toMatchObject({
      id: session.id,
    });
  });

  test("reads the cached session and removes it once expired", async () => {
    const session = await store.create(sessionInput());

    await prisma.orm.public.Sessions.where({ id: session.id }).updateFirst({
      ipAddress: "192.0.2.1",
    });
    const cached = await store.findByToken(session.token);
    expect(cached?.id).toBe(session.id);
    expect(cached?.ipAddress).not.toBe("192.0.2.1");

    await redis.set(
      sessionKey(session.token),
      JSON.stringify({ ...session, expiresAt: new Date(Date.now() - 10_000) })
    );
    expect(await store.findByToken(session.token)).toBeNull();
    expect(await redis.exists(sessionKey(session.token))).toBe(0);
    expect(await findStoredSession(session.token)).toBeNull();
  });

  test("repopulates a missing cache entry from the database", async () => {
    const { token, expiresAt } = sessionInput();
    const session = await prisma.orm.public.Sessions.create({
      expiresAt: toPrismaDateTime(expiresAt),
      id: crypto.randomUUID(),
      token,
      userId,
    });

    expect(await store.findByToken(token)).toMatchObject({ id: session.id });
    expect(await redis.exists(sessionKey(token))).toBe(1);
  });

  test("combines both stores, deduplicating cached sessions and filtering expired ones", async () => {
    const cached = await store.create(sessionInput());
    const expired = await store.create(
      sessionInput(new Date(Date.now() - 1000))
    );
    const durable = await store.create(sessionInput());
    await redis.del(sessionKey(durable.token));

    const sessions = await store.findByUserId(userId);
    expect(sessions.map(({ id }) => id).toSorted()).toEqual(
      [cached.id, durable.id].toSorted()
    );
    expect(sessions.map(({ id }) => id)).not.toContain(expired.id);
  });

  test.each([true, false])(
    "persists updates with a cached session present=%s",
    async (hasCache) => {
      const session = await store.create(sessionInput());
      if (!hasCache) {
        await redis.del(sessionKey(session.token));
      }
      const updated = await store.update(session.id, {
        ipAddress: "192.0.2.7",
      });
      expect(updated?.ipAddress).toBe("192.0.2.7");
      expect(await findStoredSession(session.token)).toMatchObject({
        ipAddress: "192.0.2.7",
      });
      expect(
        JSON.parse((await redis.get(sessionKey(session.token))) ?? "{}")
      ).toMatchObject({ ipAddress: "192.0.2.7" });
    }
  );

  test("deletes one token and then all remaining user sessions from both stores", async () => {
    const first = await store.create(sessionInput());
    const second = await store.create(sessionInput());

    await store.delete(first.token);
    expect(await findStoredSession(first.token)).toBeNull();
    expect(await redis.exists(sessionKey(first.token))).toBe(0);
    expect(await findStoredSession(second.token)).not.toBeNull();

    await store.deleteByUserId(userId);
    expect(await findStoredSession(second.token)).toBeNull();
    expect(await redis.exists(sessionKey(second.token))).toBe(0);
    expect(await redis.exists(`user:sessions:${userId}`)).toBe(0);
  });
});
