import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { closePrisma, redis } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";
import { parseFeed } from "@/lib/world/parser";

const users = disposableUsers("World bookmarks");
let viewer: string | null = null;
const [story] = parseFeed(
  "science",
  "<rss><channel><item><title>Discovery</title><pubDate>Wed, 01 Jan 2020 12:00:00 GMT</pubDate><link>https://example.org/article</link></item></channel></rss>"
);
let available = true;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
mock.module("@/lib/world/feed", () => ({
  worldFeed: () => ({ stories: available ? [story] : [] }),
}));
const { GET, POST, DELETE } = await import("./route");
afterEach(users.clean);
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});
function request(method: string, key = story.key) {
  return new Request(`http://localhost/api/world/bookmarks?key=${key}`, {
    method,
  });
}
async function status(response: Promise<Response>) {
  const result = await response;
  return result.status;
}
async function savedStories() {
  const response = await GET(request("GET"));
  return response.json();
}
test("rejects guests, malformed keys and untrusted articles", async () => {
  viewer = null;
  expect(await status(GET(request("GET")))).toBe(401);
  expect(await status(POST(request("POST")))).toBe(401);
  viewer = await users.create();
  expect(await status(POST(request("POST", "bad")))).toBe(400);
  expect(await status(POST(request("POST", "0".repeat(64))))).toBe(404);
});
test("bookmarks are private, idempotent and outlive the feed", async () => {
  available = true;
  const owner = await users.create();
  viewer = owner;
  expect(await status(POST(request("POST")))).toBe(204);
  expect(await status(POST(request("POST")))).toBe(204);
  const keys = await GET(
    new Request("http://localhost/api/world/bookmarks?keys=1")
  );
  expect(await keys.json()).toEqual([story.key]);
  available = false;
  viewer = await users.create();
  expect(await savedStories()).toEqual([]);
  await DELETE(request("DELETE"));
  viewer = owner;
  expect(await savedStories()).toEqual([
    expect.objectContaining({
      key: story.key,
      title: story.title,
      published: Date.UTC(2020, 0, 1, 12),
      url: story.url,
    }),
  ]);
  await DELETE(request("DELETE"));
  expect(await savedStories()).toEqual([]);
});
