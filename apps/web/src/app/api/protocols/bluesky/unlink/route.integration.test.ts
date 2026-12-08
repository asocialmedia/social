import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Bluesky unlink tests");
const accounts = prisma.orm.public.Accounts;
let viewer: string | null;
let owner: string;
let peer: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { POST } = await import("./route");

beforeEach(async () => {
  [owner, peer] = await Promise.all([users.create(), users.create()]);
  viewer = owner;
  await accounts.createAll([
    { accountId: `${owner}.bsky.social`, providerId: "bluesky", userId: owner },
    { accountId: `${peer}.bsky.social`, providerId: "bluesky", userId: peer },
    { accountId: owner, providerId: "google", userId: owner },
  ]);
});

afterEach(users.clean);
afterAll(closePrisma);

test("unauthenticated requests leave the linked account intact", async () => {
  viewer = null;
  const response = await POST();
  expect(response.status).toBe(401);
  expect(
    await accounts.first({ providerId: "bluesky", userId: owner })
  ).not.toBeNull();
});

test("unlinks only the requesting account's Bluesky identity and is idempotent", async () => {
  const response = await POST();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(
    await accounts.first({ providerId: "bluesky", userId: owner })
  ).toBeNull();
  expect(
    await accounts.first({ providerId: "bluesky", userId: peer })
  ).not.toBeNull();
  expect(
    await accounts.first({ providerId: "google", userId: owner })
  ).not.toBeNull();
  const repeat = await POST();
  expect(await repeat.json()).toEqual({ ok: true });
});
