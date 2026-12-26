import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  prisma,
  redis,
  saveNetworkPreferences,
  toPrismaDateTime,
} from "@asm/db";
import { defaultNetworkPreferences } from "@asm/protocols/discovery";

// Service-backed coverage for GET gusts.
// Verify stored posts, follows, preferences, and pagination.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run gusts integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer: string | null;
let fixtureViewer: string;
let author: string;
let postId: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

beforeEach(async () => {
  viewer = `gusts-${crypto.randomUUID()}`;
  fixtureViewer = viewer;
  author = `gusts-author-${crypto.randomUUID()}`;
  await Promise.all([createUser(viewer as string), createUser(author)]);
  const post = await tables.Posts.create({
    content: "A gust",
    isGust: true,
    userId: author,
  });
  postId = post.id;
  await tables.PostMedia.create({
    _type: "VIDEO",
    mimeType: "video/mp4",
    postId,
    status: "READY",
    url: "/fixtures/gust.mp4",
    userId: post.userId,
  });
});

afterEach(async () => {
  await tables.Posts.where({ userId: author }).deleteAndCount();
  await tables.Follows.where((row) =>
    row.followerId.in([fixtureViewer])
  ).deleteAndCount();
  await tables.Users.where((user) =>
    user.id.in([fixtureViewer, author])
  ).deleteAndCount();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("following mode requires authentication", async () => {
  viewer = null;
  const response = await GET(
    new Request("http://localhost/api/gusts?mode=following")
  );
  expect(response.status).toBe(401);
});

test("returns the requested gust at the top via real storage", async () => {
  viewer = viewer as string;
  const response = await GET(
    new Request(`http://localhost/api/gusts?initialId=${postId}`)
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { posts: { id: string }[] };
  expect(body.posts[0]?.id).toBe(postId);
});

const readFollowingGusts = () =>
  GET(new Request("http://localhost/api/gusts?mode=following"));

test("following mode reads only eligible followed Gusts", async () => {
  const before = await readFollowingGusts();
  expect(before.status).toBe(200);
  expect(await before.json()).toMatchObject({ mode: "following", posts: [] });
  await tables.Follows.create({
    followerId: fixtureViewer,
    followingId: author,
  });
  const after = await readFollowingGusts();
  expect(after.status).toBe(200);
  expect(await after.json()).toMatchObject({
    mode: "following",
    posts: [{ id: postId }],
  });
});

test("stored adult and moderated flags gate an initial Gust", async () => {
  const read = () =>
    GET(
      new Request(
        `http://localhost/api/gusts?initialId=${postId}&excludeModerated=1`
      )
    );
  await tables.Posts.where({ id: postId }).updateFirst({
    explicitContent: true,
  });
  const adult = await read();
  const adultPage = await adult.json();
  expect(adultPage.posts.map(({ id }: { id: string }) => id)).not.toContain(
    postId
  );
  await tables.Posts.where({ id: postId }).updateFirst({
    explicitContent: false,
    moderated: true,
  });
  const moderated = await read();
  const moderatedPage = await moderated.json();
  expect(moderatedPage.posts.map(({ id }: { id: string }) => id)).not.toContain(
    postId
  );
});

async function createGusts(contents: string[]) {
  const now = Date.now();
  const posts = await tables.Posts.createAll(
    contents.map((content, index) => ({
      aura: 5,
      content,
      createdAt: toPrismaDateTime(new Date(now + 60_000 - index * 1000)),
      isGust: true,
      userId: author,
    }))
  );
  await tables.PostMedia.createAll(
    posts.map(({ id }) => ({
      _type: "VIDEO",
      mimeType: "video/mp4",
      postId: id,
      status: "READY",
      url: "/fixtures/gust.mp4",
      userId: author,
    }))
  );
  return posts.map(({ id }) => id);
}

test("guest paging caps take, skips media-less rows, and restarts at a missing anchor", async () => {
  const mediaLess = await tables.Posts.create({
    content: "No video",
    isGust: true,
    userId: author,
  });
  viewer = null;
  const ids = await createGusts(
    Array.from({ length: 22 }, (_, index) => `Gust ${index}`)
  );
  const response = await GET(
    new Request(
      `http://localhost/api/gusts?take=100&cursor=${crypto.randomUUID()}`
    )
  );
  expect(response.status).toBe(200);
  const page = await response.json();
  expect(page.posts.map(({ id }: { id: string }) => id)).toEqual(
    ids.slice(0, 20)
  );
  expect(page.nextCursor).toBe(ids.at(19));
  const next = await GET(
    new Request(`http://localhost/api/gusts?take=100&cursor=${page.nextCursor}`)
  );
  expect(next.status).toBe(200);
  const nextPage = await next.json();
  const nextIds = nextPage.posts.map(({ id }: { id: string }) => id);
  expect(nextIds.slice(0, 2)).toEqual(ids.slice(20));
  expect(nextIds).not.toContain(mediaLess.id);
});

test("an initial Gust consumes one slot and the next page resumes at the chronological boundary", async () => {
  const ids = await createGusts(
    Array.from({ length: 12 }, (_, index) => `Gust ${index}`)
  );
  const initial = ids.at(-1);
  const response = await GET(
    new Request(`http://localhost/api/gusts?initialId=${initial}&take=5`)
  );
  const first = await response.json();
  expect(response.status).toBe(200);
  expect(first.posts.map(({ id }: { id: string }) => id)).toEqual([
    initial,
    ...ids.slice(0, 4),
  ]);
  expect(first.nextCursor).toBe(ids.at(3));
  const continued = await GET(
    new Request(`http://localhost/api/gusts?cursor=${first.nextCursor}&take=5`)
  );
  const next = await continued.json();
  expect(continued.status).toBe(200);
  expect(next.posts.map(({ id }: { id: string }) => id)).toEqual(
    ids.slice(4, 9)
  );
});

test("stored exclusions preserve a filtered page's cursor, and explicit opt-in applies only to the viewer", async () => {
  const ids = await createGusts([
    ...Array.from({ length: 10 }, () => "#FurryArt #furryimages"),
    "A safe landscape",
  ]);
  await tables.Posts.where({ id: postId }).updateFirst({
    explicitContent: true,
  });
  await saveNetworkPreferences(
    fixtureViewer,
    {
      ...defaultNetworkPreferences(),
      birthdayInput: "1990-01-01",
      avoidedTopics: ["furry"],
    },
    0
  );
  const response = await GET(new Request("http://localhost/api/gusts"));
  expect(await response.json()).toEqual({ nextCursor: ids.at(9), posts: [] });
  const initial = await GET(
    new Request(`http://localhost/api/gusts?initialId=${ids.at(0)}&take=20`)
  );
  const page = await initial.json();
  const visible = page.posts.map(({ id }: { id: string }) => id);
  expect(visible).toContain(ids.at(-1));
  expect(visible).not.toContain(ids.at(0));
  expect(visible).not.toContain(postId);
  await saveNetworkPreferences(
    fixtureViewer,
    { ...defaultNetworkPreferences(), showExplicitContent: true },
    1
  );
  const optedIn = await GET(
    new Request(`http://localhost/api/gusts?initialId=${postId}`)
  );
  const optedInPage = await optedIn.json();
  expect(optedInPage.posts[0]?.id).toBe(postId);
  viewer = null;
  const guest = await GET(
    new Request(`http://localhost/api/gusts?initialId=${postId}`)
  );
  const guestPage = await guest.json();
  expect(guestPage.posts.map(({ id }: { id: string }) => id)).not.toContain(
    postId
  );
});
