import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Hacker News bookmark state tests");
let viewer: string | null = null;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { POST } = await import("./route");
afterEach(users.clean);
afterAll(closePrisma);

const request = (storyIds: unknown) =>
  POST(
    new Request("http://localhost/api/hackernews/bookmark-states", {
      body: JSON.stringify({ storyIds }),
      method: "POST",
    })
  );

test("rejects unauthenticated requests", async () => {
  viewer = null;
  const response = await request([10]);
  expect(response.status).toBe(401);
});

test("empty and non-integer story IDs yield an empty map", async () => {
  viewer = await users.create();
  const [empty, malformed] = await Promise.all([
    request([]),
    request(["10", null, 1.5]),
  ]);
  expect(await empty.json()).toEqual({ bookmarked: {} });
  expect(await malformed.json()).toEqual({ bookmarked: {} });
});

test("returns the viewer's requested bookmarks and ignores invalid and foreign IDs", async () => {
  viewer = await users.create();
  const other = await users.create();
  await prisma.orm.public.HNBookmark.createAll([
    { storyId: 10, userId: viewer },
    { storyId: 11, userId: other },
    { storyId: 20, userId: viewer },
  ]);
  const response = await request([10, 11, 12, "20", 20.5]);
  expect(await response.json()).toEqual({ bookmarked: { 10: true } });
});
