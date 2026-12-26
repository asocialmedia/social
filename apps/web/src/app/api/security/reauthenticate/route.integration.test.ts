import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  mock,
  test,
} from "bun:test";

import { hashPasswordWithScrypt } from "@asm/auth/core";
import {
  closePrisma,
  consumeRateLimit,
  fromPrismaDateTime,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Session reauthentication tests");
const tables = prisma.orm.public;
const oldTime = new Date("2020-01-01T00:00:00.000Z");
const password = "session-password-fixture";
let passwordHash: string;
let userId: string;
let sessionId: string;
let otherSessionId: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => ({
    session: { id: sessionId },
    user: { id: userId },
  }),
}));
const { POST } = await import("./route");

beforeAll(async () => {
  passwordHash = await hashPasswordWithScrypt(password);
});
beforeEach(async () => {
  userId = await users.create();
  const fixture = () => ({
    createdAt: toPrismaDateTime(oldTime),
    expiresAt: toPrismaDateTime(new Date(Date.now() + 60 * 60 * 1000)),
    token: crypto.randomUUID(),
    userId,
  });
  const [current, other] = await tables.Sessions.createAll([
    fixture(),
    fixture(),
  ]);
  sessionId = current.id;
  otherSessionId = other.id;
});

afterEach(users.clean);
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function authenticate(candidate = password) {
  return POST(
    new Request("http://localhost/api/security/reauthenticate", {
      body: JSON.stringify({ password: candidate }),
      headers: { "content-type": "application/json" },
      method: "POST",
    })
  );
}

function credential(accountId = userId) {
  return tables.Accounts.create({
    accountId,
    password: passwordHash,
    providerId: "credential",
    userId,
  });
}

async function createdAt(id: string) {
  const row = await tables.Sessions.first({ id });
  if (!row) {
    throw new Error("Expected the session fixture to exist.");
  }
  return fromPrismaDateTime(row.createdAt);
}

test("refreshes only the active session using the persisted password hash", async () => {
  await credential();
  const earliest = Date.now() - 1000;
  const response = await authenticate();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ success: true });
  const refreshed = await createdAt(sessionId);
  expect(refreshed.getTime()).toBeGreaterThanOrEqual(earliest);
  expect(await createdAt(otherSessionId)).toEqual(oldTime);
  expect(await tables.Sessions.where({ userId }).all()).toHaveLength(2);
});

test("an incorrect password leaves the session timestamp unchanged", async () => {
  await credential();
  const response = await authenticate("wrong-password");
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ error: "Incorrect password" });
  expect(await createdAt(sessionId)).toEqual(oldTime);
});

test("legacy and social accounts without a canonical password cannot refresh a session", async () => {
  await credential(`${userId}@example.test`);
  await tables.Accounts.create({
    accountId: crypto.randomUUID(),
    providerId: "google",
    userId,
  });
  const response = await authenticate();
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    error: "Set an account password before confirming this security change.",
  });
  expect(await createdAt(sessionId)).toEqual(oldTime);
});

test("exhausting the real Redis rate limit prevents a session update", async () => {
  await credential();
  const budget = {
    bucket: "security-reauthentication",
    identifier: userId,
    limit: 5,
    windowSeconds: 300,
  };
  const attempts = await Promise.all(
    Array.from({ length: budget.limit }, () => consumeRateLimit(budget))
  );
  expect(attempts.every((attempt) => attempt.allowed)).toBe(true);
  const response = await authenticate();
  expect(response.status).toBe(429);
  expect(await createdAt(sessionId)).toEqual(oldTime);
});

test("expired sessions stay expired even with the correct password", async () => {
  await credential();
  await tables.Sessions.where({ id: sessionId }).updateFirst({
    expiresAt: toPrismaDateTime(oldTime),
  });
  const response = await authenticate();
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({
    error: "Your session has ended. Sign in again.",
  });
  expect(await createdAt(sessionId)).toEqual(oldTime);
});
