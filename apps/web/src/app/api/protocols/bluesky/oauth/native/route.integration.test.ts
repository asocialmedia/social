import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";

import { closePrisma, prisma, redis } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

mock.module("server-only", () => ({}));
const users = disposableUsers("Native Bluesky OAuth tests");
const tables = prisma.orm.public;
const keys = new Set<string>();
let alice: string;
let bob: string;
const did = "did:plc:alice";
const savedSession = "opaque-provider-session-from-callback";
const jar = new Map<string, string>();
let user: { id: string; email: string; emailVerified: boolean } | null;
let oauthState = "";
mock.module("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      delete: (key: string) => jar.delete(key),
      get: (key: string) =>
        jar.has(key) ? { value: jar.get(key) } : undefined,
      set: (key: string, value: string) => jar.set(key, value),
    }),
}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => Promise.resolve(user ? { user } : null),
}));
mock.module("@/lib/auth/account-notices", () => ({
  accountNotices: { socialAccount: () => Promise.resolve() },
  noticeTimestamp: () => "now",
  queueNotice: () => {},
}));
const oauth = await import("@/lib/protocols/oauth");
const pendingKey = () => `asm:bluesky:oauth:pending:${alice}:${did}`;
mock.module("@/lib/protocols/oauth", () => ({
  ...oauth,
  blueskyOAuthOrigin: () => "http://localhost:3000",
  createBlueskyOAuthClient: () => ({
    authorize: (_handle: string, options: { state: string }) => {
      oauthState = options.state;
      return Promise.resolve(new URL("https://provider.test/authorize"));
    },
    callback: async () => {
      const key = pendingKey();
      keys.add(key);
      await redis.set(key, savedSession, "EX", 600);
      return {
        session: {
          did,
          fetchHandler: () =>
            Promise.resolve(Response.json({ handle: "alice.test" })),
        },
        state: oauthState,
      };
    },
  }),
}));
const { GET, POST } = await import("./route");
const {
  nativeBlueskyCallback,
  nativeFlowKey,
  nativeResultKey,
  nativeTicketKey,
  NATIVE_BLUESKY_COOKIE,
} = await import("@/lib/protocols/native-oauth");
const origin = "http://localhost:3000/api/protocols/bluesky/oauth/native";
const verifier = "a-secure-client-generated-verifier-that-is-long-enough";
const state = crypto.randomUUID();
const issue = {
  challenge: createHash("sha256").update(verifier).digest("hex"),
  handle: "alice.test",
  state,
};
const post = (body: unknown) =>
  POST(
    new Request(origin, {
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
      method: "POST",
    })
  );
async function authorize() {
  const start = await post(issue);
  const launch = (await start.json()) as { url: string };
  const ticket = new URL(launch.url).searchParams.get("ticket");
  if (!ticket) {
    throw new Error("Expected a Redis launch ticket");
  }
  const ticketKey = nativeTicketKey(ticket);
  keys.add(ticketKey);
  expect(await redis.ttl(ticketKey)).toBeGreaterThan(0);
  expect(await responseStatus(GET(new Request(launch.url)))).toBe(303);
  expect(await redis.get(ticketKey)).toBeNull();
  const nonce = jar.get(NATIVE_BLUESKY_COOKIE);
  if (!nonce) {
    throw new Error("Expected a browser nonce");
  }
  const flowKey = nativeFlowKey(nonce);
  keys.add(flowKey);
  expect(await redis.ttl(flowKey)).toBeGreaterThan(0);
  const callback = await nativeBlueskyCallback(
    new Request(
      "http://localhost:3000/api/protocols/bluesky/oauth/callback?code=provider-code"
    )
  );
  expect(callback?.status).toBe(303);
  const returned = new URL(callback?.headers.get("location") ?? "");
  const code = returned.searchParams.get("code");
  if (!code) {
    throw new Error("Expected a Redis authorization result");
  }
  keys.add(nativeResultKey(code));
  expect(await redis.get(flowKey)).toBeNull();
  expect(await redis.ttl(nativeResultKey(code))).toBeGreaterThan(0);
  return { code, launch, returned };
}
beforeEach(async () => {
  [alice, bob] = await Promise.all([users.create(), users.create()]);
  jar.clear();
  user = { email: "alice@example.test", emailVerified: true, id: alice };
});
afterEach(() => users.clean());
afterAll(async () => {
  try {
    if (keys.size) {
      await redis.del(...keys);
    }
  } finally {
    redis.disconnect();
    await closePrisma();
  }
});
const account = () =>
  tables.Accounts.where({
    accountId: did,
    providerId: "bluesky",
    userId: alice,
  }).first();

test("native launch, browser nonce, opaque return and authenticated verifier exchange form a one-use round trip", async () => {
  const { code, launch, returned } = await authorize();
  expect(returned.protocol).toBe("asocialmedia:");
  expect(returned.searchParams.get("state")).toBe(state);
  expect(returned.searchParams.has("access_token")).toBe(false);
  expect(await account()).toBeNull();
  expect(await responseStatus(GET(new Request(launch.url)))).toBe(410);
  const body = { code, verifier };
  const attempts = await Promise.all([post(body), post(body)]);
  expect(attempts.filter((response) => response.status === 200)).toHaveLength(
    1
  );
  expect([409, 410]).toContain(
    attempts.find((response) => response.status !== 200)?.status
  );
  expect(await account()).toMatchObject({
    idToken: savedSession,
    issuer: "alice.test",
  });
  expect(await redis.get(nativeResultKey(code))).toBeNull();
  expect(await redis.get(pendingKey())).toBeNull();
  expect(await responseStatus(post(body))).toBe(410);
});
test("a different user or wrong verifier cannot consume the originating app's authorization", async () => {
  const { code } = await authorize();
  user = { email: "bob@example.test", emailVerified: true, id: bob };
  expect(await responseStatus(post({ code, verifier }))).toBe(403);
  user = { email: "alice@example.test", emailVerified: true, id: alice };
  expect(
    await responseStatus(post({ code, verifier: `${verifier}-wrong` }))
  ).toBe(403);
  expect(await account()).toBeNull();
  expect(await redis.get(nativeResultKey(code))).not.toBeNull();
  expect(await responseStatus(post({ code, verifier }))).toBe(200);
  expect(await tables.Accounts.where({ userId: bob }).first()).toBeNull();
});
test("requires verified authentication and leaves ordinary web callbacks alone", async () => {
  user = null;
  expect(await responseStatus(post(issue))).toBe(401);
  user = { email: "alice@example.test", emailVerified: false, id: alice };
  expect(await responseStatus(post(issue))).toBe(403);
  expect(await nativeBlueskyCallback(new Request(origin))).toBeNull();
});

async function responseStatus(pending: Promise<Response>) {
  const response = await pending;
  return response.status;
}
