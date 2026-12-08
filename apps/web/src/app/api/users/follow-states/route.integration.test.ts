import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Follow state tests");
let viewer: string | null = null;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { POST } = await import("./route");
afterEach(users.clean);
afterAll(closePrisma);
const request = (userIds: unknown) =>
  POST(
    new Request("http://localhost/api/users/follow-states", {
      body: JSON.stringify({ userIds }),
      method: "POST",
    })
  );

test("requires authentication", async () => {
  viewer = null;
  const response = await request([]);
  expect(response.status).toBe(401);
});

test("rejects malformed and oversized ID lists and accepts empty lists", async () => {
  viewer = await users.create();
  const responses = await Promise.all([
    request("bad"),
    request([null]),
    request([""]),
    request(["a".repeat(129)]),
    request(Array.from({ length: 101 }, () => crypto.randomUUID())),
  ]);
  expect(responses.map((response) => response.status)).toEqual([
    400, 400, 400, 400, 400,
  ]);
  const empty = await request([]);
  expect(await empty.json()).toEqual({});
});

test("groups real follower counts while keeping viewer-specific membership separate", async () => {
  const [first, second, third, other] = await Promise.all(
    Array.from({ length: 4 }, () => users.create())
  );
  viewer = await users.create();
  await prisma.orm.public.Follows.createAll([
    { followerId: viewer, followingId: first },
    { followerId: other, followingId: first },
    { followerId: other, followingId: second },
  ]);
  const response = await request([first, second, third, first]);
  expect(await response.json()).toEqual({
    [first]: { followers: 2, isFollowedByUser: true },
    [second]: { followers: 1, isFollowedByUser: false },
    [third]: { followers: 0, isFollowedByUser: false },
  });
});
