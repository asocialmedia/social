import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  fromPrismaDateTime,
  prisma,
  toPrismaDateTime,
} from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Username change tests");
const tables = prisma.orm.public;
const day = 86_400_000;
let userId: string;
let viewer: string | null;
let oldName: string;
let newName: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { PATCH } = await import("./route");

beforeEach(async () => {
  userId = await users.create();
  viewer = userId;
  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 10);
  oldName = `old${suffix}`;
  newName = `new${suffix}`;
  await tables.Users.where({ id: userId }).updateFirst({ username: oldName });
});
afterEach(() => users.clean());
afterAll(() => closePrisma());

function change(username: string) {
  return PATCH(
    new Request("http://localhost/api/users/username", {
      body: JSON.stringify({ username }),
      headers: { "content-type": "application/json" },
      method: "PATCH",
    })
  );
}

const alias = (username: string, owner = userId, expires = Date.now() + day) =>
  tables.UsernameAliases.create({
    expiresAt: toPrismaDateTime(new Date(expires)),
    userId: owner,
    username,
  });

test("rejects guests and reserved or invalid handles", async () => {
  viewer = null;
  const guest = await change(newName);
  expect(guest.status).toBe(401);
  viewer = userId;
  const reserved = await change("zeph");
  const invalid = await change("bad name!");
  expect([reserved.status, invalid.status]).toEqual([400, 400]);
  expect(await tables.UsernameAliases.where({ userId }).all()).toEqual([]);
});

test("changes the persisted handle and reserves the previous username for thirty days", async () => {
  const now = Date.now();
  const response = await change(newName);
  expect(response.status).toBe(200);
  const { aliasExpiresAt } = await response.json();
  expect(await tables.Users.where({ id: userId }).first()).toMatchObject({
    username: newName,
  });
  const aliases = await tables.UsernameAliases.where({ userId }).all();
  expect(aliases).toHaveLength(1);
  expect(aliases[0].username).toBe(oldName);
  const expires = fromPrismaDateTime(aliases[0].expiresAt);
  expect(expires.toISOString()).toBe(aliasExpiresAt);
  expect(expires.getTime() - now).toBeGreaterThanOrEqual(30 * day);
  expect(expires.getTime() - now).toBeLessThan(30 * day + 5000);
});

test("reserves another account's active alias case-insensitively and releases it on expiry", async () => {
  const other = await users.create();
  const reservation = await alias(newName, other);
  const taken = await change(newName.toUpperCase());
  expect(taken.status).toBe(400);
  expect(await taken.json()).toEqual({ error: "Username is already taken" });
  await tables.UsernameAliases.where({ id: reservation.id }).updateFirst({
    expiresAt: toPrismaDateTime(new Date(Date.now() - 1000)),
  });
  const available = await change(newName);
  expect(available.status).toBe(200);
  expect(await tables.Users.where({ id: userId }).first()).toMatchObject({
    username: newName,
  });
  expect(
    await tables.UsernameAliases.where({ id: reservation.id }).first()
  ).toBeNull();
});

test("lets the owner reclaim a prior username and reserves the one being vacated", async () => {
  await alias(newName);
  const response = await change(newName);
  expect(response.status).toBe(200);
  expect(
    await tables.UsernameAliases.where({ userId }).select("username").all()
  ).toEqual([{ username: oldName }]);
});

test("limits an account with five persisted changes in thirty days", async () => {
  const oldest = new Date(Date.now() - day);
  await tables.UsernameAliases.createAll(
    Array.from({ length: 5 }, (_, index) => ({
      createdAt: toPrismaDateTime(new Date(oldest.getTime() + index * 100)),
      expiresAt: toPrismaDateTime(new Date(Date.now() + day)),
      userId,
      username: `${oldName}${index}`,
    }))
  );
  const denied = await change(newName);
  expect(denied.status).toBe(429);
  expect(await denied.json()).toEqual({
    error: "You can change your username up to 5 times every 30 days.",
    retryAfter: new Date(oldest.getTime() + 30 * day).toISOString(),
  });
  expect(await tables.Users.where({ id: userId }).first()).toMatchObject({
    username: oldName,
  });
});
