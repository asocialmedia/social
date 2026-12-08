import { afterAll, afterEach, expect, test } from "bun:test";

import { searchCache } from "../../../cache/search-cache";
import prisma, { closePrisma, toPrismaDateTime } from "../../prisma";
import { redis } from "../../redis";
import { withoutRedis } from "../../redis-integration-fixtures";
import { rankingAssignment } from "../experiments/attribution";
import {
  FYP_PROFILE_KEY_PREFIX,
  buildAndCacheProfile,
  getNotInterestedPostIds,
  getPersonalizedFeedPage,
  getRecommendationProfile,
  invalidateFypProfile,
} from "./feed-service";

const userIds = new Set<string>();
const keys = new Set<string>();
const minute = 60_000;
const timestamp = Date.now() - 20 * 24 * 60 * minute;

async function createUser() {
  const id = crypto.randomUUID();
  userIds.add(id);
  await prisma.orm.public.Users.create({ displayName: id, id, username: id });
  return id;
}

async function createPost(
  userId: string,
  age: number,
  attributes: { aura?: number; isGust?: boolean; moderated?: boolean } = {}
) {
  const post = await prisma.orm.public.Posts.create({
    content: "Feed persistence fixture",
    createdAt: toPrismaDateTime(new Date(timestamp - age * minute)),
    userId,
    ...attributes,
  });
  return post.id;
}

function profileKey(userId: string) {
  const key = `${FYP_PROFILE_KEY_PREFIX}${userId}`;
  keys.add(key);
  return key;
}

afterEach(async () => {
  if (keys.size > 0) {
    await redis.del(...keys);
    keys.clear();
  }
  if (userIds.size > 0) {
    await prisma.orm.public.Users.where((user) =>
      user.id.in([...userIds])
    ).deleteAndCount();
    userIds.clear();
  }
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("the continuation anchor points to the oldest candidate even when it was not served", async () => {
  const [viewer, firstAuthor, secondAuthor, thirdAuthor] = await Promise.all([
    createUser(),
    createUser(),
    createUser(),
    createUser(),
  ]);
  profileKey(viewer);
  const [first, second, oldest] = await Promise.all([
    createPost(firstAuthor, 2, { aura: 900 }),
    createPost(secondAuthor, 5, { aura: 450 }),
    createPost(thirdAuthor, 30),
  ]);
  const page = await getPersonalizedFeedPage({
    cursor: `fyp.post.0.${timestamp}`,
    pageSize: 2,
    userId: viewer,
  });
  expect(page.posts.map(({ id }) => id)).toEqual([first, second]);
  expect(page.anchorCursor).toBe(oldest);
  expect(page.nextCursor).toBe(`fyp.post.2.${timestamp}`);
});

test("an empty candidate window returns an empty page without an anchor", async () => {
  const viewer = await createUser();
  profileKey(viewer);
  await createPost(viewer, 1);
  expect(
    await getPersonalizedFeedPage({
      cursor: `fyp.post.0.${timestamp}`,
      pageSize: 20,
      userId: viewer,
    })
  ).toEqual({ anchorCursor: null, nextCursor: null, posts: [] });
});

test("the post pool filters own, visited, past-cursor, Gust and dismissed posts, with optional moderation", async () => {
  const [viewer, author] = await Promise.all([createUser(), createUser()]);
  profileKey(viewer);
  const [visible, moderated, visited, dismissed, gust, own, future] =
    await Promise.all([
      createPost(author, 1),
      createPost(author, 2, { moderated: true }),
      createPost(author, 3),
      createPost(author, 4),
      createPost(author, 5, { isGust: true }),
      createPost(viewer, 6),
      createPost(author, -1),
    ]);
  await prisma.orm.public.PostVisits.create({
    postId: visited,
    userId: viewer,
  });
  expect(await getNotInterestedPostIds(viewer)).toEqual([]);
  await prisma.orm.public.RecommendationEvents.createAll([
    { eventType: "NOT_INTERESTED", postId: dismissed, userId: viewer },
    { eventType: "NOT_INTERESTED", postId: dismissed, userId: viewer },
  ]);
  expect(await getNotInterestedPostIds(viewer)).toEqual([dismissed]);
  expect(await getNotInterestedPostIds("")).toEqual([]);
  const options = {
    cursor: `fyp.post.0.${timestamp}`,
    pageSize: 20,
    userId: viewer,
  };
  const defaultPage = await getPersonalizedFeedPage(options);
  expect(defaultPage.posts.map(({ id }) => id).toSorted()).toEqual(
    [visible, moderated].toSorted()
  );
  const filtered = await getPersonalizedFeedPage({
    ...options,
    excludeModerated: true,
  });
  expect(filtered.posts.map(({ id }) => id)).toEqual([visible]);
  expect([visited, dismissed, gust, own, future]).not.toContain(
    filtered.anchorCursor
  );
});

test("cached profile reads preserve the stored profile despite new durable history", async () => {
  const viewer = await createUser();
  const key = profileKey(viewer);
  const cached = await getRecommendationProfile(viewer);
  await createPost(viewer, 1, { aura: 250 });
  expect(await getRecommendationProfile(viewer)).toEqual(cached);
  expect(await redis.get(key)).toBe(JSON.stringify(cached));
  await invalidateFypProfile(viewer);
  expect(await redis.get(key)).toBeNull();
});

test("Network persona cursor snapshots are scoped to the requested revision and skip the legacy profile", async () => {
  const [viewer, author] = await Promise.all([createUser(), createUser()]);
  const key = profileKey(viewer);
  const [old, recent] = await Promise.all([
    createPost(author, 30),
    createPost(author, 1),
  ]);
  const scope = "default:9";
  const snapshot = `rec:fyp:v3:${rankingAssignment(viewer).variant}:${viewer}:post:${timestamp}:false:false:false:${scope}`;
  keys.add(snapshot);
  await redis.set(
    snapshot,
    JSON.stringify({ anchor: old, ids: [old] }),
    "EX",
    60
  );
  const options = {
    cursor: `fyp.post.0.${timestamp}`,
    networkProfile: { authorWeights: {}, tagWeights: { software: 5 } },
    pageSize: 20,
    userId: viewer,
  };
  const pinned = await getPersonalizedFeedPage({
    ...options,
    networkScope: scope,
  });
  expect(pinned.posts.map(({ id }) => id)).toEqual([old]);
  const rebuilt = await getPersonalizedFeedPage({
    ...options,
    networkScope: "default:10",
  });
  expect(rebuilt.posts.map(({ id }) => id)).toContain(recent);
  expect(await redis.get(key)).toBeNull();
});

test("profiles use query, account and legacy post search history without durable engagement", async () => {
  const [viewer, account, author] = await Promise.all([
    createUser(),
    createUser(),
    createUser(),
  ]);
  const key = profileKey(viewer);
  const history = `user:${viewer}:search:history`;
  keys.add(history);
  await searchCache.addToHistory(viewer, "hello #rust world");
  await redis.zadd(
    history,
    Date.now(),
    JSON.stringify({ type: "user", user: { id: account } }),
    Date.now(),
    JSON.stringify({
      post: { authorId: author, id: crypto.randomUUID() },
      type: "post",
    })
  );
  const profile = await buildAndCacheProfile(viewer);
  expect(profile.tagWeights.hello).toBeGreaterThan(0);
  expect(profile.authorWeights[account]).toBeGreaterThan(0);
  expect(profile.authorWeights[author]).toBeGreaterThan(0);
  expect(await redis.get(key)).toBe(JSON.stringify(profile));
});

test("profile invalidation tolerates a real Redis command timeout", async () => {
  const viewer = await createUser();
  const key = profileKey(viewer);
  await redis.set(key, "profile", "EX", 60);
  await expect(
    withoutRedis(() => invalidateFypProfile(viewer))
  ).resolves.toBeUndefined();
});
