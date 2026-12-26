import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Group-add policy tests");
const accounts = prisma.orm.public.Users;
let reader: string;
let peer: string;
let viewer: string | null;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET, PATCH } = await import("./route");

beforeEach(async () => {
  [reader, peer] = await Promise.all([users.create(), users.create()]);
  viewer = reader;
  await Promise.all([
    accounts
      .where({ id: reader })
      .updateFirst({ groupAddPolicy: "FOLLOWING_ONLY" }),
    accounts
      .where({ id: peer })
      .updateFirst({ groupAddPolicy: "NO_DIRECT_ADDS" }),
  ]);
});

afterEach(users.clean);
afterAll(closePrisma);

function patch(body: unknown) {
  return PATCH(
    new Request("http://localhost/api/users/privacy/group-add-policy", {
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "content-type": "application/json" },
      method: "PATCH",
    })
  );
}

test("reads the requesting account's stored setting", async () => {
  const response = await GET();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ groupAddPolicy: "FOLLOWING_ONLY" });
  viewer = peer;
  const other = await GET();
  expect(await other.json()).toEqual({ groupAddPolicy: "NO_DIRECT_ADDS" });
});

test("rejects signed-out reads and writes", async () => {
  viewer = null;
  const [read, write] = await Promise.all([
    GET(),
    patch({ groupAddPolicy: "EVERYONE" }),
  ]);
  expect([read.status, write.status]).toEqual([401, 401]);
  expect(await accounts.first({ id: reader })).toMatchObject({
    groupAddPolicy: "FOLLOWING_ONLY",
  });
});

test("returns not found when the session outlives its account", async () => {
  await accounts.where({ id: reader }).deleteAndCount();
  const [read, write] = await Promise.all([
    GET(),
    patch({ groupAddPolicy: "EVERYONE" }),
  ]);
  expect([read.status, write.status]).toEqual([404, 404]);
  expect(await accounts.first({ id: peer })).toMatchObject({
    groupAddPolicy: "NO_DIRECT_ADDS",
  });
});

test.each(["EVERYONE", "FOLLOWING_ONLY", "NO_DIRECT_ADDS"] as const)(
  "persists %s on the requesting account only",
  async (groupAddPolicy) => {
    await accounts.where({ id: reader }).updateFirst({
      groupAddPolicy:
        groupAddPolicy === "FOLLOWING_ONLY" ? "EVERYONE" : "FOLLOWING_ONLY",
    });
    const response = await patch({ groupAddPolicy });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ groupAddPolicy, ok: true });
    expect(await accounts.first({ id: reader })).toMatchObject({
      groupAddPolicy,
    });
    expect(await accounts.first({ id: peer })).toMatchObject({
      groupAddPolicy: "NO_DIRECT_ADDS",
    });
  }
);

test("rejects invalid policies and malformed bodies without a write", async () => {
  const responses = await Promise.all([
    ...["followers_only", "", 1, null, undefined].map((groupAddPolicy) =>
      patch({ groupAddPolicy })
    ),
    patch("not json"),
  ]);
  expect(responses.map((response) => response.status)).toEqual([
    400, 400, 400, 400, 400, 400,
  ]);
  expect(await accounts.first({ id: reader })).toMatchObject({
    groupAddPolicy: "FOLLOWING_ONLY",
  });
});

test("ignores additional fields while saving the declared preference", async () => {
  const response = await patch({ extra: true, groupAddPolicy: "EVERYONE" });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    groupAddPolicy: "EVERYONE",
    ok: true,
  });
  expect(await accounts.first({ id: reader })).toMatchObject({
    groupAddPolicy: "EVERYONE",
  });
});
