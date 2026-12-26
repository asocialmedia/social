import { afterAll, afterEach, describe, expect, test } from "bun:test";

import prisma, { closePrisma, toPrismaDateTime } from "../prisma";
import { redis } from "../redis";
import { withoutRedis } from "../redis-integration-fixtures";
import {
  computeAuraSignals,
  getAuraSignalsForUsers,
  invalidateAuraSignals,
} from "./signals";

const users: string[] = [];

async function createUser(aura: number) {
  const id = crypto.randomUUID();
  await prisma.orm.public.Users.create({
    aura,
    createdAt: toPrismaDateTime(new Date(Date.now() - 90 * 86_400_000)),
    displayName: "Aura fixture",
    id,
    username: `aura-${id}`,
  });
  users.push(id);
  return id;
}

afterEach(async () => {
  const ids = users.splice(0);
  await invalidateAuraSignals(ids);
  if (ids.length > 0) {
    await prisma.orm.public.Users.where((user) =>
      user.id.in(ids)
    ).deleteAndCount();
  }
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

describe("aura signals against PostgreSQL and Redis", () => {
  test("builds the full signal bundle from the ledger", async () => {
    const userId = await createUser(2500);
    const now = Date.now();
    await prisma.orm.public.AuraLogs.createAll([
      {
        _type: "POST_CREATION",
        amount: 10,
        createdAt: toPrismaDateTime(new Date(now - 3_600_000)),
        issuerId: userId,
        userId,
      },
      {
        _type: "MODERATION_PENALTY",
        amount: -4,
        createdAt: toPrismaDateTime(new Date(now - 86_400_000)),
        issuerId: userId,
        userId,
      },
    ]);

    const signals = await computeAuraSignals(userId);
    expect(signals?.lifetimeAura).toBe(2500);
    expect(signals?.credibility).toBeGreaterThan(0.9);
    expect(signals?.credibility).toBeLessThan(1);
    expect(signals?.visibilityWeight).toBe(1);
    expect(signals?.momentum).toBeCloseTo(6, 5);
  });

  test("unknown users yield null", async () => {
    expect(await computeAuraSignals(crypto.randomUUID())).toBeNull();
  });

  test("writes through on miss and reads the cached signal until invalidated", async () => {
    const userId = await createUser(4200);
    const initialSignals = await getAuraSignalsForUsers([userId]);
    const first = initialSignals.get(userId);
    const key = `aura:signals:${userId}`;
    expect(first?.lifetimeAura).toBe(4200);
    expect(JSON.parse((await redis.get(key)) ?? "{}")).toEqual(first);
    expect(await redis.ttl(key)).toBeGreaterThan(0);

    await prisma.orm.public.Users.where({ id: userId }).updateFirst({
      aura: 5100,
    });
    const cachedSignals = await getAuraSignalsForUsers([userId]);
    expect(cachedSignals.get(userId)).toEqual(first);

    await invalidateAuraSignals([userId]);
    expect(await redis.get(key)).toBeNull();
    const refreshedSignals = await getAuraSignalsForUsers([userId]);
    expect(refreshedSignals.get(userId)?.lifetimeAura).toBe(5100);
  });

  test("serves a computed signal during a Redis outage", async () => {
    const userId = await createUser(100);
    const signals = await withoutRedis(() => getAuraSignalsForUsers([userId]));
    expect(signals.get(userId)?.lifetimeAura).toBe(100);
  });
});
