import { afterAll, afterEach, expect, test } from "bun:test";

import prisma, { closePrisma, toPrismaDateTime } from "../prisma";
import {
  BadgeLimitError,
  EARLY_AURA_THRESHOLD,
  EARLY_DEADLINE,
  grantBadge,
  grantEarlyBadgeIfQualified,
  grantShitposterBadgeIfQualified,
  revokeBadge,
  SHITPOSTER_THRESHOLD,
  SHITPOSTER_WINDOW_MS,
  sweepEarlyBadges,
  syncTrendingBadges,
} from "./badges";

const users = new Set<string>();
const duringEarlyWindow = new Date(EARLY_DEADLINE.getTime() - 1000);

async function createUser(
  fields: { aura?: number; badge?: string; badges?: string[] } = {}
) {
  const id = crypto.randomUUID();
  users.add(id);
  await prisma.orm.public.Users.create({
    displayName: id,
    id,
    username: id,
    ...fields,
  });
  return id;
}

function userBadges(id: string) {
  return prisma.orm.public.Users.select("badge", "badges")
    .where({ id })
    .first();
}

afterEach(async () => {
  if (users.size > 0) {
    await prisma.orm.public.Users.where((user) =>
      user.id.in([...users])
    ).deleteAndCount();
    users.clear();
  }
});

afterAll(closePrisma);

test("appends a badge once and materializes legacy badges", async () => {
  const user = await createUser({ badge: "dev" });
  expect(await grantBadge(user, "shitposter")).toBe(true);
  expect(await grantBadge(user, "shitposter")).toBe(false);
  expect(await userBadges(user)).toEqual({
    badge: "dev",
    badges: ["dev", "shitposter"],
  });
});

test("protects the legacy author badge from another grant or revocation", async () => {
  const holder = await createUser({ badge: "author" });
  const challenger = await createUser();
  await expect(grantBadge(challenger, "author")).rejects.toThrow(
    BadgeLimitError
  );
  await expect(revokeBadge(holder, "author")).rejects.toThrow(BadgeLimitError);
  expect(await userBadges(holder)).toMatchObject({ badge: "author" });
  expect(await userBadges(challenger)).toMatchObject({ badge: null });
});

test("concurrent author grants leave exactly one holder", async () => {
  const [first, second] = await Promise.all([createUser(), createUser()]);
  const outcomes = await Promise.allSettled([
    grantBadge(first, "author"),
    grantBadge(second, "author"),
  ]);
  expect(outcomes).toEqual(
    expect.arrayContaining([
      { status: "fulfilled", value: true },
      { reason: expect.any(BadgeLimitError), status: "rejected" },
    ])
  );
  const holders = await prisma.orm.public.Users.where({
    badge: "author",
  }).all();
  expect(holders).toHaveLength(1);
});

test("revokes array and legacy-only badges and ignores missing badges and accounts", async () => {
  const user = await createUser({ badge: "dev", badges: ["early"] });
  expect(await revokeBadge(user, "early")).toBe(true);
  expect(await userBadges(user)).toEqual({ badge: "dev", badges: ["dev"] });
  expect(await revokeBadge(user, "early")).toBe(false);

  const legacy = await createUser({ badge: "dev" });
  expect(await revokeBadge(legacy, "dev")).toBe(true);
  expect(await userBadges(legacy)).toEqual({ badge: null, badges: [] });
  expect(await revokeBadge(crypto.randomUUID(), "dev")).toBe(false);
});

test("grants the posting badge once only after the recent root-post threshold", async () => {
  const userId = await createUser();
  await prisma.orm.public.Posts.createAll(
    Array.from({ length: SHITPOSTER_THRESHOLD - 1 }, () => ({
      content: "Badge fixture",
      userId,
    }))
  );
  await prisma.orm.public.Posts.create({
    content: "Outside the qualifying window",
    createdAt: toPrismaDateTime(
      new Date(Date.now() - SHITPOSTER_WINDOW_MS - 60_000)
    ),
    userId,
  });
  expect(await grantShitposterBadgeIfQualified(userId)).toBe(false);
  await prisma.orm.public.Posts.create({ content: "Qualifying post", userId });
  expect(await grantShitposterBadgeIfQualified(userId)).toBe(true);
  expect(await grantShitposterBadgeIfQualified(userId)).toBe(false);
  expect(await userBadges(userId)).toMatchObject({ badges: ["shitposter"] });
});

test("grants early at the aura threshold before the deadline", async () => {
  const eligible = await createUser({ aura: EARLY_AURA_THRESHOLD });
  const below = await createUser({ aura: EARLY_AURA_THRESHOLD - 1 });
  expect(await grantEarlyBadgeIfQualified(eligible, EARLY_DEADLINE)).toBe(
    false
  );
  expect(await grantEarlyBadgeIfQualified(below, duringEarlyWindow)).toBe(
    false
  );
  expect(await grantEarlyBadgeIfQualified(eligible, duringEarlyWindow)).toBe(
    true
  );
});

test("pages through eligible accounts and skips existing early badge holders", async () => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error("Run badge sweeps with bun run test --integration.");
  }
  const [first, second, existing] = await Promise.all([
    createUser({ aura: EARLY_AURA_THRESHOLD }),
    createUser({ aura: EARLY_AURA_THRESHOLD }),
    createUser({ aura: EARLY_AURA_THRESHOLD, badges: ["early"] }),
  ]);
  expect(await sweepEarlyBadges(duringEarlyWindow, 1)).toBe(2);
  expect(await Promise.all([first, second, existing].map(userBadges))).toEqual([
    { badge: null, badges: ["early"] },
    { badge: null, badges: ["early"] },
    { badge: null, badges: ["early"] },
  ]);
  expect(await sweepEarlyBadges(duringEarlyWindow)).toBe(0);
});

test("syncs the trending cohort, including no-op and empty updates", async () => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error(
      "Run trending badge tests with bun run test --integration."
    );
  }
  const [old, stays, fresh] = await Promise.all([
    createUser({ badges: ["trending"] }),
    createUser({ badges: ["trending"] }),
    createUser(),
  ]);
  expect(await syncTrendingBadges([stays, fresh])).toEqual({
    granted: 1,
    revoked: 1,
  });
  expect(await userBadges(old)).toMatchObject({ badges: [] });
  expect(await userBadges(fresh)).toMatchObject({ badges: ["trending"] });
  expect(await syncTrendingBadges([stays, fresh])).toEqual({
    granted: 0,
    revoked: 0,
  });
  expect(await syncTrendingBadges([])).toEqual({ granted: 0, revoked: 2 });
});
