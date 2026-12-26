import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";

import { verifyPasswordWithScrypt } from "@asm/auth/core";
import { closePrisma, prisma } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Password setup tests");
const tables = prisma.orm.public;
const password = "Valid-fixture-pass123!";
const digest = createHash("sha1").update(password).digest("hex").toUpperCase();
const breachQueries: string[] = [];
let viewer: string | null;
let userId: string;
let compromised = false;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { POST } = await import("./route");

const originalFetch = globalThis.fetch;
globalThis.fetch = Object.assign(
  (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.hostname === "api.pwnedpasswords.com") {
      breachQueries.push(url.pathname);
      return Promise.resolve(
        new Response(`${digest.slice(5)}:${compromised ? 17 : 0}`)
      );
    }
    if (url.pathname === "/api/trpc/email.notifyPasswordChanged") {
      return Promise.resolve(Response.json({ ok: true }));
    }
    return Promise.reject(new Error(`Unexpected request to ${url.origin}`));
  },
  { preconnect: originalFetch.preconnect }
);

beforeEach(async () => {
  userId = await users.create();
  viewer = userId;
  compromised = false;
  breachQueries.length = 0;
  await tables.Users.where({ id: userId }).updateFirst({ emailVerified: true });
});
afterEach(() => users.clean());
afterAll(async () => {
  globalThis.fetch = originalFetch;
  await closePrisma();
});

function submit(value = password) {
  return POST(
    new Request("http://localhost/api/users/password", {
      body: JSON.stringify({ password: value }),
      headers: { "content-type": "application/json" },
      method: "POST",
    })
  );
}

const credentials = () =>
  tables.Accounts.where({ providerId: "credential", userId }).all();

test("requires a session and a verified recovery email before checking a password", async () => {
  viewer = null;
  const guest = await submit();
  expect(guest.status).toBe(401);
  viewer = userId;
  await tables.Users.where({ id: userId }).updateFirst({
    emailVerified: false,
  });
  const unverified = await submit();
  expect(unverified.status).toBe(400);
  await tables.Users.where({ id: userId }).updateFirst({
    email: "reddit-id@reddit.placeholder.invalid",
    emailVerified: true,
  });
  const placeholder = await submit();
  expect(placeholder.status).toBe(400);
  expect(breachQueries).toEqual([]);
  expect(await credentials()).toEqual([]);
});

test("creates the canonical credential and mirrors a verifiable scrypt hash", async () => {
  const response = await submit();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ success: true });
  expect(breachQueries).toEqual([`/range/${digest.slice(0, 5)}`]);
  const rows = await credentials();
  expect(rows).toEqual([
    expect.objectContaining({
      accountId: userId,
      issuer: "local:credential",
      userId,
    }),
  ]);
  const stored = rows[0].password;
  if (!stored) {
    throw new Error("Expected a stored password hash");
  }
  expect(await verifyPasswordWithScrypt(password, stored)).toBe(true);
  expect(await tables.Users.where({ id: userId }).first()).toMatchObject({
    passwordHash: stored,
  });

  const duplicate = await submit("A-different-password!");
  expect(duplicate.status).toBe(409);
  expect(await credentials()).toEqual(rows);
  expect(await tables.Users.where({ id: userId }).first()).toMatchObject({
    passwordHash: stored,
  });
});

test("returns the safe breach message without creating a credential", async () => {
  compromised = true;
  const response = await submit();
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({
    error: expect.stringContaining("data breach"),
  });
  expect(await credentials()).toEqual([]);
  expect(await tables.Users.where({ id: userId }).first()).toMatchObject({
    passwordHash: null,
  });
});
