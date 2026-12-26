import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { hashPasswordWithScrypt, hybridSessionStore } from "@asm/auth/core";
import { measureLatency } from "@asm/config/local-latency";
import { closePrisma, prisma, redis, toPrismaDateTime } from "@asm/db";
import { SignJWT } from "jose";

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

function request(token?: string, cookie?: string): Request {
  return new Request("http://localhost/", {
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(cookie ? { cookie } : {}),
    },
  });
}

mock.module("../email/notify", () => ({
  notifyNewClientLogin: () => {},
  notifySocialAccount: () => {},
  notifyTwoFactorChanged: () => {},
}));
const { auth } = await import("./config");
const { getSessionFromRequest, optionalAuth, requireAuth } =
  await import("./middleware");

function tokenFor(id?: string): Promise<string> {
  const secret = new TextEncoder().encode(process.env.NEXTAUTH_SECRET);
  const issuer = process.env.APP_URL ?? "http://localhost:3000";
  return new SignJWT(id ? { sub: id } : {})
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setIssuer(issuer)
    .setAudience(issuer)
    .setExpirationTime("2h")
    .sign(secret);
}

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
  const token = await tokenFor(id);
  tokens.push(token);
  const result = await getSessionFromRequest(request(token));
  expect(result.session?.userId).toBe(id);
  expect(result.user?.id).toBe(id);
  expect(await tables.Sessions.where({ token }).first()).toMatchObject({
    id: result.session?.id,
    userId: id,
  });
});

test("clears a stored expired ban and accepts the cached session", async () => {
  const id = `mw-expired-ban-${crypto.randomUUID()}`;
  await createUser(id, {
    banExpires: toPrismaDateTime(new Date(Date.now() - 60_000)),
    banReason: "Expired fixture",
    banned: true,
  });
  const created = await hybridSessionStore.create({
    expiresAt: new Date(Date.now() + 3_600_000),
    token: `mw-token-${crypto.randomUUID()}`,
    userId: id,
  });
  tokens.push(created.token);
  const result = await getSessionFromRequest(request(created.token));
  expect(result.session?.id).toBe(created.id);
  expect(await tables.Users.where({ id }).first()).toMatchObject({
    banExpires: null,
    banReason: null,
    banned: false,
  });
});

test("rejects a stale cached session after its user is deleted", async () => {
  const id = `mw-deleted-${crypto.randomUUID()}`;
  await createUser(id);
  const created = await hybridSessionStore.create({
    expiresAt: new Date(Date.now() + 3_600_000),
    token: `mw-token-${crypto.randomUUID()}`,
    userId: id,
  });
  tokens.push(created.token);
  await tables.Users.where({ id }).deleteFirst();
  expect(await hybridSessionStore.findByToken(created.token)).not.toBeNull();
  expect(await getSessionFromRequest(request(created.token))).toEqual({
    session: null,
    user: null,
  });
  await redis.del(`user:sessions:${id}`);
});

test("signed tokens without a subject or stored user cannot create a session", async () => {
  const claims = await Promise.all([tokenFor(), tokenFor(crypto.randomUUID())]);
  for (const token of claims) {
    // oxlint-disable-next-line no-await-in-loop -- exercise each signed token independently
    const result = await getSessionFromRequest(request(token));
    expect(result).toEqual({ session: null, user: null });
  }
  expect(
    await tables.Sessions.where((row) => row.token.in(claims)).all()
  ).toEqual([]);
});

test("uses the Better Auth cookie and rejects an invalid bearer", async () => {
  const id = `mw-browser-${crypto.randomUUID()}`;
  const email = `${id}@example.test`;
  const password = "fixture-browser-password";
  await createUser(id, { emailVerified: true });
  await tables.Accounts.create({
    accountId: id,
    password: await hashPasswordWithScrypt(password),
    providerId: "credential",
    userId: id,
  });
  const signedIn = await auth.api.signInEmail({
    asResponse: true,
    body: { email, password },
  });
  expect(signedIn.status).toBe(200);
  const cookie = signedIn.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  expect(cookie).toContain("session_token=");

  const browser = await requireAuth(request(undefined, cookie));
  expect(browser.session?.userId).toBe(id);
  expect(browser.user?.username).toBe(id);
  const fallback = await getSessionFromRequest(request("invalid", cookie));
  expect(fallback).toEqual({ session: null, user: null });
  expect(await optionalAuth(request())).toEqual({ session: null, user: null });
  await expect(requireAuth(request())).rejects.toThrow("Unauthorized");
});

test("only successful credential login upgrades a wrapped legacy hash and its mirror", async () => {
  const previous = process.env.AUTH_ARGON2ID_WRITES;
  const id = `mw-upgrade-${crypto.randomUUID()}`;
  const email = `${id}@example.test`;
  const password = "fixture-upgrade-password";
  const legacy = JSON.stringify({
    hash: await hashPasswordWithScrypt(password),
  });
  await createUser(id, { emailVerified: true, passwordHash: legacy });
  await tables.Accounts.create({
    accountId: id,
    userId: id,
    providerId: "credential",
    password: legacy,
  });
  const signIn = (value: string) =>
    auth.api.signInEmail({
      asResponse: true,
      body: { email, password: value },
    });
  const stored = async () => {
    const account = await tables.Accounts.select("password")
      .where({ userId: id })
      .first();
    return account?.password;
  };
  try {
    process.env.AUTH_ARGON2ID_WRITES = "true";
    expect(await signIn("incorrect-password")).toMatchObject({ ok: false });
    expect(await stored()).toBe(legacy);
    expect(await signIn(password)).toMatchObject({ status: 200 });
    const upgraded = await stored();
    expect(upgraded).toStartWith("$argon2id$");
    const user = await tables.Users.select("passwordHash")
      .where({ id })
      .first();
    expect(user?.passwordHash).toBe(upgraded);
    delete process.env.AUTH_ARGON2ID_WRITES;
    expect(await signIn(password)).toMatchObject({ status: 200 });
    expect(await stored()).toBe(upgraded);
  } finally {
    if (previous === undefined) {
      delete process.env.AUTH_ARGON2ID_WRITES;
    } else {
      process.env.AUTH_ARGON2ID_WRITES = previous;
    }
  }
});

if (process.env.ASM_BENCH_CHAT === "1") {
  test("local latency credential login", async () => {
    const id = `timing-${crypto.randomUUID()}`;
    const password = "local-login-benchmark";
    const legacy = await hashPasswordWithScrypt(password);
    await createUser(id, { emailVerified: true, passwordHash: legacy });
    await tables.Accounts.create({
      accountId: id,
      userId: id,
      providerId: "credential",
      password: legacy,
    });
    const login = async () => {
      const response = await auth.api.signInEmail({
        asResponse: true,
        body: { email: `${id}@example.test`, password },
      });
      expect(response.status).toBe(200);
    };
    const previous = process.env.AUTH_ARGON2ID_WRITES;
    try {
      process.env.AUTH_ARGON2ID_WRITES = "false";
      await measureLatency("scrypt login", login);
      process.env.AUTH_ARGON2ID_WRITES = "true";
      const start = performance.now();
      await login();
      console.log(
        `[local latency] first upgrade ${(performance.now() - start).toFixed(2)}ms`
      );
      const account = await tables.Accounts.select("password")
        .where({ userId: id })
        .first();
      expect(account?.password).toStartWith("$argon2id$");
      await measureLatency("Argon2id login", login);
    } finally {
      if (previous === undefined) {
        delete process.env.AUTH_ARGON2ID_WRITES;
      } else {
        process.env.AUTH_ARGON2ID_WRITES = previous;
      }
    }
  }, 60_000);
}

test("username upgrade keeps the previous browser session valid and email login usable", async () => {
  const id = crypto.randomUUID();
  const username = `user${id.slice(0, 8)}`;
  const email = `${id}@example.test`;
  const password = "fixture-username-migration";
  const legacy = await hashPasswordWithScrypt(password);
  await createUser(id, { username, emailVerified: true, passwordHash: legacy });
  await tables.Accounts.create({
    accountId: id,
    userId: id,
    providerId: "credential",
    password: legacy,
  });
  const previous = process.env.AUTH_ARGON2ID_WRITES;
  try {
    process.env.AUTH_ARGON2ID_WRITES = "false";
    const original = await auth.api.signInEmail({
      asResponse: true,
      body: { email, password },
    });
    const cookie = original.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    expect(cookie).toContain("session_token=");
    process.env.AUTH_ARGON2ID_WRITES = "true";
    const upgraded = await auth.api.signInUsername({
      asResponse: true,
      body: { username, password },
    });
    expect(upgraded.status).toBe(200);
    const account = await tables.Accounts.select("password")
      .where({ userId: id })
      .first();
    expect(account?.password).toStartWith("$argon2id$");
    const browser = await requireAuth(request(undefined, cookie));
    expect(browser.session?.userId).toBe(id);
    process.env.AUTH_ARGON2ID_WRITES = "false";
    const returning = await auth.api.signInEmail({
      asResponse: true,
      body: { email, password },
    });
    expect(returning.status).toBe(200);
  } finally {
    if (previous === undefined) {
      delete process.env.AUTH_ARGON2ID_WRITES;
    } else {
      process.env.AUTH_ARGON2ID_WRITES = previous;
    }
  }
});
