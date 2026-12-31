import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis, toPrismaDateTime } from "@asm/db";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run followers integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer: string | null;
let fixtureViewer: string;
let target: string;

const getSessionFromApi = () => (viewer ? { user: { id: viewer } } : null);
mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({ result: getSessionFromApi() }),
  getSessionFromApi,
}));
const { DELETE, GET, POST } = await import("./route");

async function createUser(id: string, aura = 0): Promise<void> {
  await tables.Users.create({
    aura,
    createdAt: toPrismaDateTime(new Date(0)),
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

function context(userId: string) {
  return { params: Promise.resolve({ userId }) };
}

beforeEach(async () => {
  viewer = `follower-${crypto.randomUUID()}`;
  fixtureViewer = viewer;
  target = `followed-${crypto.randomUUID()}`;
  await Promise.all([createUser(fixtureViewer, 12_000), createUser(target)]);
});

afterEach(async () => {
  await tables.AuraLogs.where({ issuerId: fixtureViewer }).deleteAndCount();
  await tables.Follows.where({ followerId: fixtureViewer }).deleteAndCount();
  await tables.Users.where((user) =>
    user.id.in([fixtureViewer, target])
  ).deleteAndCount();
});

async function auraBalances() {
  const [follower, followed] = await Promise.all(
    [fixtureViewer, target].map((id) =>
      tables.Users.select("aura").where({ id }).first()
    )
  );
  return [follower?.aura, followed?.aura];
}

function ledger() {
  return tables.AuraLogs.where({ issuerId: fixtureViewer })
    .select("_type", "amount", "commentId", "postId", "targetUserId", "userId")
    .orderBy((entry) => entry._type.asc())
    .all();
}

function follow(followedId = target) {
  return POST(
    new Request("http://localhost/follow", { method: "POST" }),
    context(followedId)
  );
}

function unfollow() {
  return DELETE(
    new Request("http://localhost/unfollow", { method: "DELETE" }),
    context(target)
  );
}

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("requires authentication for writes", async () => {
  viewer = null;
  const response = await POST(
    new Request("http://localhost/follow", { method: "POST" }),
    context(target)
  );
  expect(response.status).toBe(401);
});

test("follow is idempotent and unfollow removes it", async () => {
  const first = await follow();
  expect(first.status).toBe(200);
  const storedFollow = await tables.Follows.where({
    followerId: fixtureViewer,
    followingId: target,
  }).first();
  expect(storedFollow).toMatchObject({ gainedAura: 10, givenAura: 1 });
  expect(await auraBalances()).toEqual([12_001, 10]);
  const awardLedger = await ledger();
  expect(awardLedger).toEqual([
    {
      _type: "FOLLOW_GAINED",
      amount: 10,
      commentId: null,
      postId: null,
      targetUserId: target,
      userId: target,
    },
    {
      _type: "FOLLOW_GIVEN",
      amount: 1,
      commentId: null,
      postId: null,
      targetUserId: fixtureViewer,
      userId: fixtureViewer,
    },
  ]);
  const second = await follow();
  expect(second.status).toBe(200);
  expect(await auraBalances()).toEqual([12_001, 10]);
  expect(await ledger()).toEqual(awardLedger);
  const listed = await GET(
    new Request("http://localhost/followers"),
    context(target)
  );
  expect(listed.status).toBe(200);
  expect(await listed.json()).toMatchObject({
    followers: 1,
    isFollowedByUser: true,
  });
  const removed = await unfollow();
  expect(removed.status).toBe(200);
  const stored = await tables.Follows.where({
    followerId: fixtureViewer,
  }).all();
  expect(stored).toHaveLength(0);
});

test("self-follow cannot create an edge or issue aura", async () => {
  const response = await follow(fixtureViewer);
  expect(response.status).toBe(400);
  expect(
    await tables.Follows.where({ followerId: fixtureViewer }).all()
  ).toEqual([]);
  expect(await ledger()).toEqual([]);
});

test.each([4, 0])(
  "unfollow reverses exactly the stored aura amounts when the gain was %s",
  async (storedGain) => {
    const storedStipend = storedGain > 0 ? 1 : 0;
    await tables.Users.where({ id: target }).updateFirst({ aura: 5 });
    await tables.Follows.create({
      followerId: fixtureViewer,
      followingId: target,
      gainedAura: storedGain,
      givenAura: storedStipend,
    });
    const response = await unfollow();
    expect(response.status).toBe(200);
    expect(
      await tables.Follows.where({ followerId: fixtureViewer }).all()
    ).toEqual([]);
    expect(await auraBalances()).toEqual([
      12_000 - storedStipend,
      5 - storedGain,
    ]);
    const reversed = await ledger();
    if (storedGain === 0) {
      expect(reversed).toEqual([]);
    } else {
      expect(reversed).toEqual([
        {
          _type: "FOLLOW_GAINED",
          amount: -storedGain,
          commentId: null,
          postId: null,
          targetUserId: target,
          userId: target,
        },
        {
          _type: "FOLLOW_GIVEN",
          amount: -storedStipend,
          commentId: null,
          postId: null,
          targetUserId: fixtureViewer,
          userId: fixtureViewer,
        },
      ]);
    }
  }
);

test("a racing block severs follows, prevents refollow in both directions and never restores follows", async () => {
  const { POST: block } = await import("../../../../api/messages/blocks/route");
  const { GET: outgoingBlock, DELETE: unblock } =
    await import("../../../../api/messages/blocks/[userId]/route");
  const sendBlock = () =>
    block(
      new Request("http://localhost/api/messages/blocks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: target }),
      })
    );
  await tables.Follows.create({
    followerId: target,
    followingId: fixtureViewer,
  });
  const [first, second] = await Promise.all([
    sendBlock(),
    sendBlock(),
    follow(),
  ]);
  expect([first.status, second.status]).toEqual([201, 201]);
  const state = await outgoingBlock(
    new Request("http://localhost"),
    context(target)
  );
  expect(await state.json()).toEqual({ blocked: true });
  const denied = await follow();
  expect(denied.status).toBe(404);
  viewer = target;
  const reverseState = await outgoingBlock(
    new Request("http://localhost"),
    context(fixtureViewer)
  );
  expect(await reverseState.json()).toEqual({ blocked: false });
  const reverse = await follow(fixtureViewer);
  expect(reverse.status).toBe(404);
  viewer = fixtureViewer;
  await unblock(new Request("http://localhost"), context(target));
  expect(
    await tables.Follows.where((row) =>
      row.followerId.in([target, fixtureViewer])
    ).all()
  ).toEqual([]);
  const allowed = await follow();
  expect(allowed.status).toBe(200);
});

test("blocked authors and direct quotes stay hidden after applying id filters", async () => {
  const { getUserDataQuery, getPostDataQuery, findVisiblePost } =
    await import("@asm/db");
  const post = await tables.Posts.select("id").create({
    userId: target,
    content: "fixture",
  });
  const quote = await tables.Posts.select("id").create({
    userId: fixtureViewer,
    content: "reply",
    parentPostId: post.id,
  });
  expect(await findVisiblePost(post.id, fixtureViewer)).toBeTruthy();
  await tables.Blocks.create({ blockerId: target, blockedId: fixtureViewer });
  expect(
    await getUserDataQuery(prisma.orm, fixtureViewer)
      .where({ id: target })
      .first()
  ).toBeNull();
  expect(
    await getUserDataQuery(prisma.orm, target)
      .where({ id: fixtureViewer })
      .first()
  ).toBeNull();
  expect(
    await getPostDataQuery(prisma.orm, fixtureViewer)
      .where({ id: post.id })
      .first()
  ).toBeNull();
  expect(await findVisiblePost(quote.id, fixtureViewer)).toBeNull();
  expect(await findVisiblePost(post.id, fixtureViewer)).toBeNull();
  expect(await findVisiblePost(post.id, "")).toBeTruthy();
});
