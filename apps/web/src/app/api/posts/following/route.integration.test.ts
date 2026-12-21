import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  prisma,
  readNetworkPreferences,
  redis,
  saveNetworkPreferences,
  toPrismaDateTime,
} from "@asm/db";

import { setAdultBirthday } from "@/lib/test-support/adult-viewer";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Following feed tests");
const tables = prisma.orm.public;
let user: string;
let viewer: string | null;
let landscape: string;
let adult: string;
let furry: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");

beforeEach(async () => {
  const [reader, followed, stranger] = await Promise.all([
    users.create(),
    users.create(),
    users.create(),
  ]);
  user = reader;
  viewer = reader;
  await tables.Follows.create({ followerId: reader, followingId: followed });
  const seeded = await tables.Posts.createAll([
    {
      content: "A landscape",
      createdAt: toPrismaDateTime(new Date(3000)),
      userId: followed,
    },
    {
      content: "An adult post",
      createdAt: toPrismaDateTime(new Date(2000)),
      explicitContent: true,
      userId: followed,
    },
    {
      content: "Artwork",
      createdAt: toPrismaDateTime(new Date(1000)),
      semanticTags: ["furryimages"],
      userId: followed,
    },
    { content: "From a stranger", userId: stranger },
    { content: "My own post", userId: reader },
    { content: "A Gust", isGust: true, userId: followed },
  ]);
  [landscape, adult, furry] = seeded.map(({ id }) => id);
});
afterEach(users.clean);
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

const request = () => GET(new Request("http://localhost/api/posts/following"));
async function expectFeed(...ids: string[]) {
  const response = await request();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    nextCursor: null,
    posts: ids.map((id) => expect.objectContaining({ id })),
  });
}

test("default preferences hide adult content and the query only returns eligible followed posts", async () => {
  await expectFeed(landscape);
});

test("stored topic exclusions and explicit-content opt-in affect the same feed independently", async () => {
  await setAdultBirthday(user);
  const baseline = await readNetworkPreferences(user);
  await saveNetworkPreferences(
    user,
    {
      ...baseline.preferences,
      avoidedTopics: ["furry"],
      showExplicitContent: true,
    },
    baseline.revision
  );
  await expectFeed(landscape, adult);

  const updated = await readNetworkPreferences(user);
  await saveNetworkPreferences(
    user,
    { ...updated.preferences, avoidedTopics: [] },
    updated.revision
  );
  await expectFeed(landscape, adult, furry);
});

test("requires a signed-in reader", async () => {
  viewer = null;
  const response = await request();
  expect(response.status).toBe(401);
});
