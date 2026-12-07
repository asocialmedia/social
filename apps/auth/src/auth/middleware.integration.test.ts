import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";

import { hybridSessionStore } from "@asm/auth/core";
import { closePrisma, prisma, redis } from "@asm/db";
import { SignJWT } from "jose";

// Service-backed coverage for the auth middleware token paths.
// Unit keeps the full branch matrix (fallback, error, null-user) against
// mocks. This file proves cached sessions, bans, and real JWT validation
// against stored users, the hybrid Redis+PG store, and real jose signatures.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run auth middleware integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
const tokens: string[] = [];
const userIds: string[] = [];

async function createUser(
  id: string,
  overrides: Record<string, unknown> = {}
): Promise<void> {
  await tables.Users.create({
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
    ...overrides,
  });
  userIds.push(id);
}

function request(token?: string): Request {
  return new Request("http://localhost/", {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

const { getSessionFromRequest } = await import("./middleware");

beforeEach(() => {
  process.env.NEXTAUTH_SECRET ??= "test-secret";
  process.env.APP_URL ??= "http://localhost:3000";
});

afterEach(async () => {
  for (const token of tokens.splice(0)) {
    // oxlint-disable-next-line no-await-in-loop -- cleanup is sequential by design
    await hybridSessionStore.delete(token).catch(() => null);
  }
  if (userIds.length > 0) {
    await tables.Users.where((user) =>
      user.id.in([...userIds])
    ).deleteAndCount();
    userIds.length = 0;
  }
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("uses a cached hybrid session without consulting JWT", async () => {
  const id = `mw-user-${crypto.randomUUID()}`;
  await createUser(id);
  const created = await hybridSessionStore.create({
    expiresAt: new Date(Date.now() + 3_600_000),
    token: `mw-token-${crypto.randomUUID()}`,
    userId: id,
  });
  tokens.push(created.token);
  const result = await getSessionFromRequest(request(created.token));
  expect(result.session?.id).toBe(created.id);
  expect(result.user?.id).toBe(id);
});

test("rejects a cached session for a banned user", async () => {
  const id = `mw-banned-${crypto.randomUUID()}`;
  await createUser(id, { banned: true });
  const created = await hybridSessionStore.create({
    expiresAt: new Date(Date.now() + 3_600_000),
    token: `mw-token-${crypto.randomUUID()}`,
    userId: id,
  });
  tokens.push(created.token);
  const result = await getSessionFromRequest(request(created.token));
  expect(result.session).toBeNull();
  expect(result.user).toBeNull();
});

test("creates a hybrid session from a valid uncached JWT", async () => {
  const id = `mw-jwt-${crypto.randomUUID()}`;
  await createUser(id);
  const secret = new TextEncoder().encode(
    process.env.NEXTAUTH_SECRET as string
  );
  const issuer = process.env.APP_URL as string;
  const token = await new SignJWT({ sub: id })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setIssuer(issuer)
    .setAudience(issuer)
    .setExpirationTime("2h")
    .sign(secret);
  tokens.push(token);
  const result = await getSessionFromRequest(request(token));
  expect(result.session?.userId).toBe(id);
  expect(result.user?.id).toBe(id);
});
