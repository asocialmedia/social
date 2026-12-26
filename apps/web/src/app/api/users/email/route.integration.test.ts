import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { accountResolutionStore } from "@asm/auth/core";
import { closePrisma, prisma, redis } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Email change tests");
const tables = prisma.orm.public;
const authCalls: {
  authorization: string | null;
  body: unknown;
  cookie: string | null;
  path: string;
}[] = [];
const rateKeys = new Set<string>();
const intentIds = new Set<string>();
let userId: string;
let email: string | null;
let sessionId: string;
let signedIn = true;
let failPath = "";
const currentOtp = "123456";
const newOtp = "654321";

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () =>
    signedIn
      ? { session: { id: sessionId }, user: { email, id: userId } }
      : null,
}));
mock.module("next/headers", () => ({
  headers: () =>
    new Headers({
      authorization: "Bearer fixture-token",
      cookie: "fixture-session=present",
    }),
}));
const { PATCH } = await import("./route");
const { POST } = await import("./verify/route");

const originalFetch = globalThis.fetch;
globalThis.fetch = Object.assign(
  (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    const headers = new Headers(init?.headers);
    authCalls.push({
      authorization: headers.get("authorization"),
      body: JSON.parse(String(init?.body ?? "{}")),
      cookie: headers.get("cookie"),
      path,
    });
    return Promise.resolve(
      path === failPath
        ? Response.json(
            { message: "Auth service rejected the request" },
            { status: 401 }
          )
        : Response.json({ success: true })
    );
  },
  { preconnect: originalFetch.preconnect }
);

beforeEach(async () => {
  userId = await users.create();
  email = `${userId}@example.test`;
  sessionId = crypto.randomUUID();
  signedIn = true;
  failPath = "";
  authCalls.length = 0;
  const window = Math.floor(Date.now() / 300_000);
  for (const number of [window, window + 1]) {
    rateKeys.add(`ratelimit:email-change:${userId}:${number}`);
  }
});
afterEach(async () => {
  if (intentIds.size) {
    await tables.Verification.where((row) =>
      row.id.in([...intentIds])
    ).deleteAndCount();
    intentIds.clear();
  }
  await redis.del(...rateKeys);
  rateKeys.clear();
  await users.clean();
});
afterAll(async () => {
  globalThis.fetch = originalFetch;
  redis.disconnect();
  await closePrisma();
});

function call(handler: typeof PATCH, body: unknown) {
  const verify = handler === POST;
  return handler(
    new Request(`http://localhost/api/users/email${verify ? "/verify" : ""}`, {
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "content-type": "application/json" },
      method: verify ? "POST" : "PATCH",
    })
  );
}

function newAddress() {
  return `${crypto.randomUUID()}@example.test`;
}

test("requires authentication and validates both requests before contacting auth", async () => {
  signedIn = false;
  const guest = await Promise.all([call(PATCH, {}), call(POST, {})]);
  expect(guest.map(({ status }) => status)).toEqual([401, 401]);
  signedIn = true;
  const bad = await Promise.all([
    call(PATCH, "{"),
    call(PATCH, { email: "not an email" }),
    call(PATCH, {}),
    call(POST, "{"),
    call(POST, { email: "not an email", otp: newOtp }),
    call(POST, { email: newAddress(), otp: "12" }),
  ]);
  expect(bad.map(({ status }) => status)).toEqual([
    400, 400, 400, 400, 400, 400,
  ]);
  expect(authCalls).toEqual([]);
});

test("verifies the current address, forwards the new one and never updates it in this web request", async () => {
  const next = newAddress();
  const missing = await call(PATCH, { email: next });
  expect(missing.status).toBe(400);
  expect(await missing.json()).toMatchObject({
    error: "Verification code is required",
  });
  expect(authCalls).toEqual([]);
  const started = await call(PATCH, {
    email: next.toUpperCase(),
    otp: currentOtp,
  });
  expect(started.status).toBe(200);
  expect(authCalls).toEqual([
    expect.objectContaining({
      authorization: "Bearer fixture-token",
      body: { email, otp: currentOtp },
      cookie: "fixture-session=present",
      path: "/api/auth/email-otp/verify-email",
    }),
    expect.objectContaining({
      body: { newEmail: next },
      path: "/api/auth/email-otp/request-email-change",
    }),
  ]);
  expect(await tables.Users.where({ id: userId }).first()).toMatchObject({
    email,
  });
});

test.each([null, "reddit-id@reddit.placeholder.invalid"])(
  "starts verification of a new email without a current recovery mailbox (%s)",
  async (prior) => {
    email = prior;
    await tables.Users.where({ id: userId }).updateFirst({ email });
    const next = newAddress();
    const response = await call(PATCH, { email: next });
    expect(response.status).toBe(200);
    expect(authCalls).toEqual([
      expect.objectContaining({
        body: { newEmail: next },
        path: "/api/auth/email-otp/request-email-change",
      }),
    ]);
    expect(await tables.Users.where({ id: userId }).first()).toMatchObject({
      email,
    });
  }
);

test("forwards auth-service errors and enforces the real Redis rate limit", async () => {
  const next = newAddress();
  failPath = "/api/auth/email-otp/verify-email";
  const badCurrent = await call(PATCH, { email: next, otp: currentOtp });
  expect(badCurrent.status).toBe(400);
  expect(authCalls).toHaveLength(1);
  failPath = "/api/auth/email-otp/request-email-change";
  const failed = await call(PATCH, { email: next, otp: currentOtp });
  expect(failed.status).toBe(401);
  expect(await failed.json()).toEqual({
    error: "Auth service rejected the request",
  });
  await Promise.all([...rateKeys].map((key) => redis.set(key, "5", "EX", 301)));
  const limited = await call(PATCH, { email: next, otp: currentOtp });
  expect(limited.status).toBe(429);
  expect(authCalls).toHaveLength(3);
});

test("confirmation forwards the code and reports the auth service response", async () => {
  const next = newAddress();
  failPath = "/api/auth/email-otp/change-email";
  const wrong = await call(POST, { email: next, otp: "wrong" });
  expect(wrong.status).toBe(401);
  expect(await wrong.json()).toEqual({
    error: "Auth service rejected the request",
  });
  failPath = "";
  const right = await call(POST, { email: next, otp: newOtp });
  expect(right.status).toBe(200);
  expect(await right.json()).toEqual({ success: true });
  expect(authCalls).toContainEqual(
    expect.objectContaining({
      body: { newEmail: next, otp: newOtp },
      path: "/api/auth/email-otp/change-email",
    })
  );
});

test("an occupied email creates real session-bound collision state and never implicitly merges accounts", async () => {
  const other = await users.create();
  const occupied = `${other}@example.test`;
  const started = await call(PATCH, { email: occupied, otp: currentOtp });
  expect(started.status).toBe(200);
  const { verificationId } = await started.json();
  intentIds.add(verificationId);
  expect(await accountResolutionStore.read(verificationId)).toMatchObject({
    state: {
      email: occupied,
      kind: "email",
      otherUserId: other,
      sessionId,
      userId,
    },
  });
  expect(authCalls).toContainEqual(
    expect.objectContaining({
      body: { email: occupied, id: verificationId, side: "collision" },
      path: "/api/auth/account-resolution/code",
    })
  );
  const regular = await call(POST, { email: occupied, otp: newOtp });
  expect(regular.status).toBe(409);

  const originalSession = sessionId;
  sessionId = crypto.randomUUID();
  const wrongSession = await call(POST, {
    email: occupied,
    otp: newOtp,
    verificationId,
  });
  expect(wrongSession.status).toBe(400);
  sessionId = originalSession;
  const confirmed = await call(POST, {
    email: occupied,
    otp: newOtp,
    verificationId,
  });
  expect(confirmed.status).toBe(200);
  expect(await confirmed.json()).toEqual({
    collisionId: verificationId,
    success: true,
  });
  expect(await tables.Users.where({ id: userId }).first()).toMatchObject({
    email,
  });
});
