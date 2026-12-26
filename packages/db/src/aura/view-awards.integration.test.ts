import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";

import prisma, { closePrisma, toPrismaDateTime } from "../prisma";
import { redis } from "../redis";
import { confirmViewAbuse } from "./view-abuse";
import {
  recordQualifiedPostView,
  reverseViewAura,
  reviewViewAura,
} from "./view-awards";

const tables = prisma.orm.public;
const users: string[] = [];
const now = new Date();
const day = 86_400_000;
const reason = "Reviewed the recorded view activity and related evidence";

beforeAll(() => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error("Run view award tests with bun run test --integration.");
  }
});

function createUser(role = "user", age = 20, emailVerified = true) {
  const id = crypto.randomUUID();
  users.push(id);
  return tables.Users.create({
    createdAt: toPrismaDateTime(new Date(now.getTime() - day * age)),
    displayName: id,
    emailVerified,
    id,
    role,
    username: id,
  });
}

async function createPost() {
  const author = await createUser();
  return tables.Posts.create({
    content: "Qualified view integration fixture",
    userId: author.id,
  });
}

async function viewWithReaders(postId: string, count: number) {
  const readers = await Promise.all(
    Array.from({ length: count }, () => createUser())
  );
  await Promise.all(
    readers.map((reader) => recordQualifiedPostView(postId, reader.id, now))
  );
}

afterEach(async () => {
  delete process.env.VIEW_ABUSE_REVIEWER_IDS;
  const ids = users.splice(0);
  if (ids.length) {
    await tables.ViewAbuseConfirmations.where((row) =>
      row.userId.in(ids)
    ).deleteAndCount();
    await tables.Users.where((row) => row.id.in(ids)).deleteAndCount();
  }
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("a reader can add display views on later days but qualifies for aura only once", async () => {
  const post = await createPost();
  const reader = await createUser();
  await Promise.all(
    Array.from({ length: 8 }, () =>
      recordQualifiedPostView(post.id, reader.id, now)
    )
  );
  expect(await tables.Posts.first({ id: post.id })).toMatchObject({
    eligibleViewCount: 1,
    viewCount: 1,
  });
  await recordQualifiedPostView(
    post.id,
    reader.id,
    new Date(now.getTime() + day)
  );
  expect(await tables.Posts.first({ id: post.id })).toMatchObject({
    eligibleViewCount: 1,
    viewCount: 2,
  });
});

test("young and unverified readers count as display views while authors do not", async () => {
  const post = await createPost();
  const [young, unverified] = await Promise.all([
    createUser("user", 0),
    createUser("user", 20, false),
  ]);
  await Promise.all(
    [post.userId, young.id, unverified.id].map((id) =>
      recordQualifiedPostView(post.id, id, now)
    )
  );
  expect(await tables.Posts.first({ id: post.id })).toMatchObject({
    eligibleViewCount: 0,
    rankedViewCount: 0,
    viewCount: 2,
  });
  await recordQualifiedPostView(
    post.id,
    young.id,
    new Date(now.getTime() + 2 * day)
  );
  expect(await tables.Posts.first({ id: post.id })).toMatchObject({
    eligibleViewCount: 1,
    viewCount: 3,
  });
});

test("a private community view requires an active membership on each request", async () => {
  const [author, reader] = await Promise.all([createUser(), createUser()]);
  const community = await tables.Communities.create({
    _type: "PRIVATE",
    description: "Private view integration fixture",
    name: "Private views",
    ownerId: author.id,
    slug: crypto.randomUUID(),
  });
  const post = await tables.Posts.create({
    communityId: community.id,
    content: "Private community post",
    userId: author.id,
  });
  const membership = await tables.CommunityMembers.create({
    communityId: community.id,
    userId: reader.id,
  });
  expect(await recordQualifiedPostView(post.id, reader.id, now)).toMatchObject({
    outcome: "qualified",
    viewCount: 1,
  });
  await tables.CommunityMembers.where({ id: membership.id }).deleteFirst();
  expect(
    await recordQualifiedPostView(
      post.id,
      reader.id,
      new Date(now.getTime() + day)
    )
  ).toEqual({ outcome: "unavailable", viewCount: 0 });
  expect(await tables.Posts.first({ id: post.id })).toMatchObject({
    eligibleViewCount: 1,
    viewCount: 1,
  });
});

test("pays a real milestone once and permits only one linked reversal", async () => {
  const post = await createPost();
  const reviewer = await createUser("admin");
  await viewWithReaders(post.id, 10);
  const award = await tables.AuraLogs.first({
    _type: "POST_VIEWS_MILESTONE",
    postId: post.id,
  });
  expect(award).toMatchObject({ amount: 1, eligibleViews: 10 });
  if (!award) {
    throw new Error("Expected a qualified view award.");
  }
  expect(await tables.Posts.first({ id: post.id })).toMatchObject({
    aura: 1,
    rankedViewCount: 10,
  });
  const reversals = await Promise.all([
    reverseViewAura(award.id, reviewer.id, reason),
    reverseViewAura(award.id, reviewer.id, reason),
  ]);
  expect(reversals.filter(Boolean)).toHaveLength(1);
  expect(await tables.Users.first({ id: post.userId })).toMatchObject({
    aura: 0,
    banned: false,
  });
  expect(await tables.Posts.first({ id: post.id })).toMatchObject({
    aura: 0,
    eligibleViewCount: 10,
    rankedViewCount: 0,
  });
  expect(
    await tables.AuraLogs.first({ reversesAuraLogId: award.id })
  ).toMatchObject({ amount: -1, moderationReason: reason });
  await tables.Users.where({ id: reviewer.id }).deleteAndCount();
  const replacement = await createUser("admin");
  expect(await reverseViewAura(award.id, replacement.id, reason)).toBeNull();
  expect(
    await tables.ViewAuraReversals.first({ awardId: award.id })
  ).toMatchObject({ moderatorId: reviewer.id });
});

test("holds payouts over the author budget and releases or rejects pending awards", async () => {
  const post = await createPost();
  const reviewer = await createUser("admin");
  await tables.AuraLogs.create({
    _type: "POST_VIEWS_MILESTONE",
    amount: 200,
    issuerId: post.userId,
    userId: post.userId,
  });
  await viewWithReaders(post.id, 10);
  expect(await tables.Posts.first({ id: post.id })).toMatchObject({
    aura: 0,
    eligibleViewCount: 10,
    rankedViewCount: 0,
    viewAuraHoldReason: "AUTHOR_DAILY_AWARD_LIMIT",
  });
  expect(
    await reviewViewAura(post.id, "release", reviewer.id, reason)
  ).toMatchObject({ amount: 1, held: false });
  await viewWithReaders(post.id, 10);
  expect(
    await reviewViewAura(post.id, "reject", reviewer.id, reason)
  ).toMatchObject({ amount: 0, held: false });
  expect(await tables.Posts.first({ id: post.id })).toMatchObject({
    aura: 1,
    eligibleViewCount: 10,
    rankedViewCount: 10,
    reviewedEligibleViewCount: 10,
    viewAuraHoldReason: null,
  });
});

test("rejected pending views do not count toward later bonus thresholds", async () => {
  const post = await createPost();
  const reviewer = await createUser("admin");
  await tables.Posts.where({ id: post.id }).updateFirst({
    eligibleViewCount: 999,
  });
  await reviewViewAura(post.id, "hold", reviewer.id, reason);
  await reviewViewAura(post.id, "reject", reviewer.id, reason);
  await viewWithReaders(post.id, 1);
  expect(await tables.Posts.first({ id: post.id })).toMatchObject({
    aura: 0,
    eligibleViewCount: 1,
    reviewedEligibleViewCount: 0,
  });
});

test("a newly established audience spike holds aura without suspending readers or author", async () => {
  const post = await createPost();
  const audience = await Promise.all(
    Array.from({ length: 49 }, () => createUser("user", 1))
  );
  const timestamp = toPrismaDateTime(now);
  await tables.PostViewReaders.createAll(
    audience.map(({ id }) => ({
      firstViewedAt: timestamp,
      lastViewedAt: timestamp,
      postId: post.id,
      userId: id,
    }))
  );
  await viewWithReaders(post.id, 10);
  expect(await tables.Posts.first({ id: post.id })).toMatchObject({
    aura: 0,
    eligibleViewCount: 10,
    rankedViewCount: 0,
    viewAuraHoldReason: "CONCENTRATED_NEW_READERS",
  });
  expect(await tables.Users.first({ id: post.userId })).toMatchObject({
    banned: false,
  });
  expect(
    await tables.ViewAbuseConfirmations.where({ postId: post.id }).all()
  ).toEqual([]);
});

test("a suspension requires independent confirmations and a link to a held post", async () => {
  const post = await createPost();
  const [first, second, third, bystander] = await Promise.all([
    createUser("admin"),
    createUser(),
    createUser(),
    createUser(),
  ]);
  process.env.VIEW_ABUSE_REVIEWER_IDS = [second.id, third.id].join(",");
  const report = (moderatorId: string, userId = post.userId) =>
    confirmViewAbuse({
      evidence: reason,
      moderatorId,
      postId: post.id,
      userId,
    });

  expect(await report(first.id)).toBeNull();
  await reviewViewAura(post.id, "hold", first.id, reason);
  expect(await report(first.id, bystander.id)).toBeNull();
  expect(await report(first.id, first.id)).toBeNull();
  expect(await report(second.id)).toEqual({ banned: false, recorded: false });
  expect(await report(first.id)).toEqual({ banned: false, recorded: true });
  expect(await report(first.id)).toEqual({ banned: false, recorded: false });
  await reviewViewAura(post.id, "reject", first.id, reason);
  await reviewViewAura(post.id, "hold", first.id, reason);
  expect(await report(second.id)).toEqual({ banned: false, recorded: false });
  expect(await report(first.id)).toEqual({ banned: false, recorded: true });
  await tables.ViewAbuseConfirmations.where({ postId: post.id }).updateFirst({
    createdAt: toPrismaDateTime(new Date(now.getTime() - 8 * day)),
  });
  expect(await report(second.id)).toEqual({ banned: false, recorded: false });
  expect(await report(first.id)).toEqual({ banned: false, recorded: true });
  expect(await tables.Users.first({ id: post.userId })).toMatchObject({
    banned: false,
  });
  expect(await report(second.id)).toEqual({ banned: true, recorded: true });
  expect(await tables.Users.first({ id: post.userId })).toMatchObject({
    banned: true,
  });
  await tables.Users.where({ id: post.userId }).updateFirst({
    banExpires: null,
    banned: false,
  });
  expect(await report(third.id)).toEqual({ banned: false, recorded: false });
  expect(await tables.Users.first({ id: post.userId })).toMatchObject({
    banned: false,
  });
});
