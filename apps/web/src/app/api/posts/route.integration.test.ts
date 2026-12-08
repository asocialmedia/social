import { afterAll, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";

import {
  IDEMPOTENCY_TTL_SECONDS,
  idempotencyRedisKey,
} from "@/lib/posts/idempotency";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Post creation tests");
const tables = prisma.orm.public;
const keys: string[] = [];
const communities: string[] = [];
let session: { user: { id: string } } | null = null;
let readSession = () => session;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => readSession(),
}));
mock.module("@/lib/seo/indexnow", () => ({
  submitManyToIndexNow: () => Promise.resolve(),
}));
const { POST } = await import("./route");

afterAll(async () => {
  try {
    if (keys.length) {
      await redis.del(...keys);
    }
    if (communities.length) {
      await tables.Communities.where((row) =>
        row.id.in(communities)
      ).deleteAndCount();
    }
    await users.clean();
  } finally {
    redis.disconnect();
    await closePrisma();
  }
});

function request(body: unknown, key?: string) {
  return new Request("http://localhost/api/posts", {
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      ...(key ? { "idempotency-key": key } : {}),
    },
    method: "POST",
  });
}

function newKey(userId: string, key = crypto.randomUUID()) {
  const redisKey = idempotencyRedisKey(userId, key);
  keys.push(redisKey);
  return { key, redisKey };
}

test("rejects guests and malformed requests", async () => {
  session = null;
  const guest = await POST(request({ content: "hi" }));
  expect(guest.status).toBe(401);
  session = { user: { id: await users.create() } };
  const badKey = await POST(request({}, "short"));
  const badBody = await POST(request("{not json"));
  expect([badKey.status, badBody.status]).toEqual([400, 400]);
  expect(
    await tables.Posts.where({ userId: session.user.id }).select("id").all()
  ).toHaveLength(0);
});

test("persists one post and returns its id on retries with the same Redis key", async () => {
  const userId = await users.create();
  session = { user: { id: userId } };
  const { key, redisKey } = newKey(userId);
  const created = await POST(
    request({ content: "First post", mediaIds: [] }, key)
  );
  expect(created.status).toBe(201);
  const { id } = (await created.json()) as { id: string };
  expect(await tables.Posts.where({ id }).first()).toMatchObject({
    content: "First post",
    userId,
  });
  expect(await redis.get(redisKey)).toBe(id);
  expect(await redis.ttl(redisKey)).toBeGreaterThan(
    IDEMPOTENCY_TTL_SECONDS - 5
  );
  const retry = await POST(request({ content: "Different content" }, key));
  expect(retry.status).toBe(409);
  expect(await retry.json()).toEqual({ error: "duplicate", postId: id });
  expect(await tables.Posts.where({ userId }).select("id").all()).toHaveLength(
    1
  );

  const other = await users.create();
  session = { user: { id: other } };
  const otherKey = newKey(other, key);
  const separate = await POST(
    request({ content: "Another author's post" }, key)
  );
  expect(separate.status).toBe(201);
  expect(await redis.get(otherKey.redisKey)).not.toBe(id);
  expect(
    await tables.Posts.where({ userId: other }).select("id").all()
  ).toHaveLength(1);
});

test("a concurrent retry waits while the first request owns the Redis claim", async () => {
  const userId = await users.create();
  session = { user: { id: userId } };
  const { key, redisKey } = newKey(userId);
  const enteredAction = Promise.withResolvers<undefined>();
  const resumeAction = Promise.withResolvers<undefined>();
  let sessionReads = 0;
  readSession = async () => {
    sessionReads += 1;
    if (sessionReads === 2) {
      enteredAction.resolve();
      await resumeAction.promise;
    }
    return session;
  };
  const pending = POST(request({ content: "One post" }, key));
  try {
    await Promise.race([enteredAction.promise, pending]);
    expect(await redis.get(redisKey)).toBe("pending");
    const retry = await POST(request({ content: "One post" }, key));
    expect(retry.status).toBe(409);
    expect(retry.headers.get("retry-after")).toBe("2");
    expect(await retry.json()).toEqual({ error: "in-flight" });
  } finally {
    resumeAction.resolve();
    readSession = () => session;
    const first = await pending;
    expect(first.status).toBe(201);
  }
  expect(await tables.Posts.where({ userId }).select("id").all()).toHaveLength(
    1
  );
});

test("a denied community write releases the key for a retry after joining", async () => {
  const [ownerId, userId] = await Promise.all([users.create(), users.create()]);
  const community = await tables.Communities.create({
    description: "A community",
    name: "Posting group",
    ownerId,
    slug: crypto.randomUUID(),
  });
  communities.push(community.id);
  session = { user: { id: userId } };
  const { key, redisKey } = newKey(userId);
  const body = { communityId: community.id, content: "A contribution" };
  const denied = await POST(request(body, key));
  expect(denied.status).toBe(400);
  expect(await denied.json()).toEqual({
    error: "Join this community before posting in it",
  });
  expect(await redis.get(redisKey)).toBeNull();
  await tables.CommunityMembers.create({
    communityId: community.id,
    role: "MEMBER",
    status: "ACTIVE",
    userId,
  });
  const retried = await POST(request(body, key));
  expect(retried.status).toBe(201);
  expect(
    await tables.Posts.where({ communityId: community.id, userId })
      .select("id")
      .all()
  ).toHaveLength(1);
});

test("maps action validation, lost authentication and internal errors", async () => {
  const userId = await users.create();
  session = { user: { id: userId } };
  const invalid = await POST(request({}));
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toMatchObject({
    error: "A post needs either a caption or an attachment",
  });

  let authenticated = true;
  readSession = () => {
    const result = authenticated ? session : null;
    authenticated = false;
    return result;
  };
  try {
    const denied = await POST(request({ content: "Will not post" }));
    expect(denied.status).toBe(401);
  } finally {
    readSession = () => session;
  }

  const { key, redisKey } = newKey(userId);
  const internal = await POST(request(null, key));
  expect(internal.status).toBe(500);
  expect(await internal.json()).toEqual({
    error: "Couldn't create your post, try again?",
  });
  expect(await redis.get(redisKey)).toBeNull();
  expect(await tables.Posts.where({ userId }).select("id").all()).toHaveLength(
    0
  );
});
