import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import {
  ACCOUNT_SESSION_LIMIT,
  closePrisma,
  createSubscriberConnection,
  prisma,
  redis,
  sessionEventChannel,
  toPrismaDateTime,
} from "@asm/db";

import { getAuthBaseUrl } from "@/lib/auth/auth-internal";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Session routes tests");
const sessions = prisma.orm.public.Sessions;
let account: string;
let stranger: string;
let current: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => ({
    session: { id: current },
    user: { id: account },
  }),
}));
mock.module("@/lib/security/session-location", () => ({
  getSessionLocation: () => Promise.resolve(null),
}));
const { DELETE, GET } = await import("./route");

function seed(userId: string, age = 0, expired = false) {
  const now = Date.now();
  return sessions.create({
    country: "IN",
    createdAt: toPrismaDateTime(new Date(now - age)),
    expiresAt: toPrismaDateTime(new Date(now + (expired ? -1000 : 60_000))),
    ipAddress: "203.0.113.10",
    token: crypto.randomUUID(),
    updatedAt: toPrismaDateTime(new Date(now - age)),
    userAgent: "Mozilla/5.0 Chrome/140.0",
    userId,
  });
}

beforeEach(async () => {
  [account, stranger] = await Promise.all([users.create(), users.create()]);
  ({ id: current } = await seed(account, 100_000));
});
afterEach(users.clean);
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

const revoke = (body: unknown) =>
  DELETE(
    new Request("http://localhost/api/security/sessions", {
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
      method: "DELETE",
    })
  );

test("lists only live metadata for the requesting account and keeps tokens private", async () => {
  await Promise.all([seed(account, 0, true), seed(stranger)]);
  const response = await GET();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const rows = await response.json();
  expect(rows).toEqual([
    expect.objectContaining({
      city: null,
      country: "IN",
      current: true,
      id: current,
      ipAddress: "203.0.113.10",
      userAgent: "Mozilla/5.0 Chrome/140.0",
    }),
  ]);
  expect(rows[0]).not.toHaveProperty("token");
});

test("rejects the current session when the database prunes it", async () => {
  await Promise.all(
    Array.from({ length: ACCOUNT_SESSION_LIMIT }, (_, index) =>
      seed(account, index * 1000)
    )
  );
  const response = await GET();
  expect(response.status).toBe(401);
  expect(await sessions.first({ id: current })).toBeNull();
  expect(await sessions.where({ userId: account }).all()).toHaveLength(
    ACCOUNT_SESSION_LIMIT
  );
});

test("looks up the owned token and emits a Redis revocation event after upstream accepts", async () => {
  const [target, foreign, expired] = await Promise.all([
    seed(account),
    seed(stranger),
    seed(account, 0, true),
  ]);
  const upstream = spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(null, { status: 204 })
  );
  const subscriber = createSubscriberConnection();
  const received = Promise.withResolvers<unknown>();
  subscriber.on("message", (_channel, message) =>
    received.resolve(JSON.parse(message))
  );
  try {
    await subscriber.subscribe(sessionEventChannel(account));
    const denied = await Promise.all(
      [foreign, expired].map(({ id }) =>
        revoke({ action: "single", sessionId: id })
      )
    );
    expect(denied.map(({ status }) => status)).toEqual([404, 404]);
    expect(upstream).not.toHaveBeenCalled();
    const response = await revoke({ action: "single", sessionId: target.id });
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledWith(
      `${getAuthBaseUrl()}/api/auth/revoke-session`,
      expect.objectContaining({
        body: JSON.stringify({ token: target.token }),
        method: "POST",
      })
    );
    const timer = setTimeout(
      () => received.reject(new Error("No Redis revocation received")),
      2000
    );
    try {
      expect(await received.promise).toEqual({
        kind: "session.revoked",
        revokedSessionId: target.id,
      });
    } finally {
      clearTimeout(timer);
    }
  } finally {
    subscriber.disconnect();
    upstream.mockRestore();
  }
});

test("surfaces the auth service's fresh-session check without publishing a revocation", async () => {
  const upstream = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ code: "SESSION_NOT_FRESH" }, { status: 403 })
  );
  const subscriber = createSubscriberConnection();
  const channel = sessionEventChannel(account);
  const marker = crypto.randomUUID();
  const seen = Promise.withResolvers<boolean>();
  const notifications: string[] = [];
  subscriber.on("message", (_channel, value) => {
    if (value === marker) {
      seen.resolve(true);
    } else {
      notifications.push(value);
    }
  });
  try {
    await subscriber.subscribe(channel);
    const denied = await revoke({ action: "all" });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({
      error:
        "For your protection, sign in again before managing signed-in devices.",
    });
    await redis.publish(channel, marker);
    const timer = setTimeout(
      () => seen.reject(new Error("No Redis marker received")),
      2000
    );
    try {
      await seen.promise;
      expect(notifications).toEqual([]);
    } finally {
      clearTimeout(timer);
    }
  } finally {
    subscriber.disconnect();
    upstream.mockRestore();
  }
});
