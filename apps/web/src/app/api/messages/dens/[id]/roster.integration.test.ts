import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  DEN_LIMITS,
  closePrisma,
  keys,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";
import { SQL } from "bun";

import {
  DEN_ADD_MEMBERS_RATE_LIMIT,
  DEN_DETAILS_RATE_LIMIT,
  DEN_ROLES_RATE_LIMIT,
} from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Den detail and roster tests");
const tables = prisma.orm.public;
const cleanupKeys = new Set<string>();
const expiry = new Date("2027-01-10T00:00:00.000Z");
let owner: string;
let elder: string;
let member: string;
let viewer: string | null;
let den: string;
let inviteCode: string;
let shortCode: string;

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { GET: details, PATCH: edit } = await import("./route");
const { GET: roster, POST: add } = await import("./members/route");

beforeEach(async () => {
  [owner, elder, member] = await Promise.all([
    users.create(),
    users.create(),
    users.create(),
  ]);
  viewer = owner;
  inviteCode = crypto.randomUUID().slice(0, 12);
  shortCode = crypto.randomUUID().slice(0, 6);
  ({ id: den } = await tables.MessageConversations.create({
    _type: "DEN",
    description: "Original description",
    inviteCode,
    inviteDurationDays: 7,
    inviteExpiresAt: toPrismaDateTime(expiry),
    inviteShortCode: shortCode,
    inviteShortCodeDurationDays: 7,
    inviteShortCodeExpiresAt: toPrismaDateTime(expiry),
    name: "The den",
    ownerId: owner,
  }));
  await tables.MessageConversationMembers.createAll([
    { conversationId: den, role: "OWNER", userId: owner },
    { conversationId: den, role: "ADMIN", userId: elder },
    { conversationId: den, role: "MEMBER", userId: member },
  ]);
});
afterEach(async () => {
  if (cleanupKeys.size) {
    await redis.del(...cleanupKeys);
  }
  cleanupKeys.clear();
  await tables.MessageConversations.where({ id: den }).deleteAndCount();
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

const denRow = () => tables.MessageConversations.where({ id: den }).first();
function quota(
  rule: typeof DEN_ADD_MEMBERS_RATE_LIMIT,
  userId = viewer ?? owner
) {
  const minute = Math.floor(Date.now() / (rule.windowSeconds * 1000));
  const prefix = `ratelimit:${rule.bucket}:${userId}`;
  if (rule.window === "sliding") {
    cleanupKeys.add(`${prefix}:sliding`);
    return `${prefix}:sliding`;
  }
  cleanupKeys.add(`${prefix}:${minute}`);
  cleanupKeys.add(`${prefix}:${minute + 1}`);
  return `${prefix}:${minute}`;
}

function invoke(handler: typeof details, body?: unknown, id = den, query = "") {
  if (viewer) {
    quota(DEN_ADD_MEMBERS_RATE_LIMIT);
    quota(DEN_DETAILS_RATE_LIMIT);
  }
  let method = "GET";
  if (handler === add) {
    method = "POST";
  }
  if (handler === edit) {
    method = "PATCH";
  }
  return handler(
    new Request(`http://localhost/api/messages/dens/${id}${query}`, {
      ...(body !== undefined && method !== "GET"
        ? { body: JSON.stringify(body) }
        : {}),
      method,
    }),
    { params: Promise.resolve({ id }) }
  );
}

function identity(userId: string) {
  return tables.MessageIdentities.create({
    encryptedPrivateKey: "encrypted",
    kdfIterations: 600_000,
    publicKey: "public-key",
    salt: "salt",
    userId,
  });
}

test("detail and roster reads enforce membership and refuse DMs", async () => {
  viewer = null;
  const guests = await Promise.all([
    invoke(details),
    invoke(roster),
    invoke(edit, {}),
    invoke(add, {}),
  ]);
  expect(guests.map(({ status }) => status)).toEqual([401, 401, 401, 401]);
  viewer = await users.create();
  const outsiders = await Promise.all([invoke(details), invoke(roster)]);
  expect(outsiders.map(({ status }) => status)).toEqual([403, 403]);
  viewer = owner;
  const missing = await invoke(details, undefined, crypto.randomUUID());
  expect(missing.status).toBe(404);
  await tables.MessageConversations.where({ id: den }).updateFirst({
    _type: "DM",
  });
  const dms = await Promise.all([invoke(details), invoke(roster)]);
  expect(dms.map(({ status }) => status)).toEqual([409, 409]);
});

test("only owners and elders see stored invite details and the badge counts current members", async () => {
  const departed = await users.create();
  await tables.MessageConversationMembers.create({
    conversationId: den,
    leftAt: toPrismaDateTime(new Date()),
    userId: departed,
  });
  const invites = {
    inviteCode,
    inviteDurationDays: 7,
    inviteExpiresAt: expiry.toISOString(),
    inviteShortCode: shortCode,
    inviteShortCodeDurationDays: 7,
    inviteShortCodeExpiresAt: expiry.toISOString(),
  };
  const ownerResponse = await invoke(details);
  viewer = elder;
  const elderResponse = await invoke(details);
  for (const response of [ownerResponse, elderResponse]) {
    // oxlint-disable-next-line no-await-in-loop
    expect(await response.json()).toMatchObject({
      canManage: true,
      den: { ...invites, memberCount: 3, name: "The den", ownerId: owner },
    });
  }
  viewer = member;
  const regular = await invoke(details);
  expect(await regular.json()).toMatchObject({
    canManage: false,
    den: {
      ...Object.fromEntries(Object.keys(invites).map((key) => [key, null])),
      memberCount: 3,
    },
  });
  const list = await invoke(roster, undefined, den, "?limit=bad");
  expect(await list.json()).toMatchObject({
    members: [
      { displayName: "Den detail and roster tests", id: owner, role: "OWNER" },
      { id: elder, role: "ADMIN" },
      { id: member, role: "MEMBER" },
    ],
  });
  expect(await redis.exists(quota(DEN_ADD_MEMBERS_RATE_LIMIT))).toBe(0);
});

test("roster paging defaults to 50 and honors the 100-member ceiling", async () => {
  const people = await Promise.all(
    Array.from({ length: DEN_LIMITS.membersMax - 3 }, () => users.create())
  );
  await tables.MessageConversationMembers.createAll(
    people.map((userId) => ({ conversationId: den, userId }))
  );
  const normal = await invoke(roster);
  const capped = await invoke(roster, undefined, den, "?limit=200");
  const { members: first } = await normal.json();
  const { members: all } = await capped.json();
  expect(first).toHaveLength(50);
  expect(all).toHaveLength(DEN_LIMITS.membersMax);
  const full = await invoke(add, { memberIds: [await users.create()] });
  expect(full.status).toBe(409);
  expect(await full.json()).toMatchObject({ code: "LIMIT_REACHED" });
  await tables.Users.where({ id: people[0] }).deleteAndCount();
  const afterDelete = await invoke(roster, undefined, den, "?limit=200");
  const { members: remaining } = await afterDelete.json();
  expect(remaining).toHaveLength(DEN_LIMITS.membersMax - 1);
  expect(remaining.some(({ id }: { id: string }) => id === people[0])).toBe(
    false
  );
});

test("edits only supplied fields, supports clearing and rejects invalid or throttled writes", async () => {
  const none = await Promise.all([
    invoke(edit, null),
    invoke(edit, { name: 123 }),
    invoke(edit, { description: [] }),
    invoke(edit, { avatarMediaId: false }),
    invoke(edit, {}),
  ]);
  expect(none.map(({ status }) => status)).toEqual([400, 400, 400, 400, 400]);
  const editKey = quota(DEN_DETAILS_RATE_LIMIT);
  expect(await redis.exists(editKey)).toBe(0);
  const badName = await invoke(edit, { name: " " });
  expect(badName.status).toBe(400);
  expect(await badName.json()).toMatchObject({ code: "INVALID_INPUT" });
  const rename = await invoke(edit, { name: "  Renamed  " });
  expect(rename.status).toBe(200);
  expect(await denRow()).toMatchObject({
    description: "Original description",
    name: "Renamed",
  });
  const avatar = await tables.PostMedia.create({
    _type: "IMAGE",
    id: crypto.randomUUID(),
    mimeType: "image/png",
    status: "READY",
    url: "https://example.test/den-avatar.png",
    userId: owner,
  });
  const fields = await invoke(edit, {
    avatarMediaId: avatar.id,
    description: " Revised ",
    name: "Final name",
  });
  expect(fields.status).toBe(200);
  expect(await denRow()).toMatchObject({
    avatarMediaId: avatar.id,
    description: "Revised",
    name: "Final name",
  });
  const cleared = await invoke(edit, { description: null });
  expect(cleared.status).toBe(200);
  expect(await denRow()).toMatchObject({
    avatarMediaId: avatar.id,
    description: null,
    name: "Final name",
  });
  expect(await redis.exists(quota(DEN_ROLES_RATE_LIMIT))).toBe(0);
  await redis.set(editKey, DEN_DETAILS_RATE_LIMIT.limit, "EX", 60);
  const limited = await invoke(edit, { name: "Throttled name" });
  expect(limited.status).toBe(429);
  expect(await denRow()).toMatchObject({ name: "Final name" });
  viewer = member;
  const denied = await invoke(edit, { name: "Forbidden name" });
  expect(denied.status).toBe(403);
});

test("a failed PostgreSQL roster read produces a safe 500", async () => {
  await using sql = new SQL(keys.DATABASE_URL);
  await sql`ALTER TABLE message_conversation_members RENAME TO message_conversation_members_unavailable`;
  try {
    const results = await Promise.all([invoke(details), invoke(roster)]);
    expect(results.map(({ status }) => status)).toEqual([500, 500]);
    const bodies = await Promise.all(
      results.map((response) => response.text())
    );
    expect(bodies.join(" ")).not.toContain("message_conversation_members");
  } finally {
    await sql`ALTER TABLE message_conversation_members_unavailable RENAME TO message_conversation_members`;
  }
});

test("validates candidate existence, identity and their outgoing follow policy", async () => {
  const invalid = await Promise.all([
    invoke(add, { memberIds: "user" }),
    invoke(add, { memberIds: [123] }),
    invoke(add, { memberIds: [] }),
    invoke(add, { memberIds: [owner] }),
  ]);
  expect(invalid.map(({ status }) => status)).toEqual([400, 400, 400, 400]);
  const missing = await invoke(add, { memberIds: [crypto.randomUUID()] });
  expect(missing.status).toBe(404);
  const candidate = await users.create();
  await tables.Users.where({ id: candidate }).updateFirst({
    groupAddPolicy: "FOLLOWING_ONLY",
  });
  const noIdentity = await invoke(add, { memberIds: [candidate] });
  expect(noIdentity.status).toBe(409);
  expect(await noIdentity.json()).toMatchObject({ code: "NO_IDENTITY" });
  await identity(candidate);
  const guarded = await invoke(add, { memberIds: [candidate] });
  expect(guarded.status).toBe(403);
  expect(await guarded.json()).toMatchObject({ code: "NOT_FOLLOWING_YOU" });

  await tables.Follows.create({ followerId: candidate, followingId: owner });
  await tables.Users.where({ id: candidate }).updateFirst({
    groupAddPolicy: "NO_DIRECT_ADDS",
  });
  const closed = await invoke(add, { memberIds: [candidate] });
  expect(closed.status).toBe(403);
  expect(await closed.json()).toMatchObject({ code: "NO_DIRECT_ADDS" });
  await tables.Users.where({ id: candidate }).updateFirst({
    groupAddPolicy: "FOLLOWING_ONLY",
  });
  const joined = await invoke(add, { memberIds: [candidate] });
  expect(joined.status).toBe(201);
  expect(await joined.json()).toEqual({ added: [candidate], ok: true });
});

test("adds only new candidates from a deduped batch, including members of blocked pairs", async () => {
  const [outsider, target, other] = await Promise.all([
    users.create(),
    users.create(),
    users.create(),
  ]);
  await Promise.all([
    identity(elder),
    identity(target),
    identity(other),
    tables.Users.where((row) =>
      row.id.in([elder, target, other])
    ).updateAndCount({
      groupAddPolicy: "EVERYONE",
    }),
    tables.Blocks.createAll([
      { blockedId: member, blockerId: target },
      { blockedId: target, blockerId: member },
      { blockedId: target, blockerId: other },
      { blockedId: outsider, blockerId: other },
    ]),
  ]);
  const joined = await invoke(add, {
    memberIds: [other, target, elder, other],
  });
  const result = await joined.json();
  expect(result).toEqual({ added: [target, other].toSorted(), ok: true });
  expect(joined.status).toBe(201);
  const stored = await tables.MessageConversationMembers.where((row) =>
    row.userId.in([target, other])
  )
    .select("invitedById", "userId")
    .all();
  expect(stored).toHaveLength(2);
  expect(stored.every(({ invitedById }) => invitedById === owner)).toBe(true);
  const key = quota(DEN_ADD_MEMBERS_RATE_LIMIT);
  expect(await redis.get(key)).toBe("1");
  await redis.set(key, DEN_ADD_MEMBERS_RATE_LIMIT.limit, "EX", 60);
  const throttled = await invoke(add, { memberIds: [outsider] });
  expect(throttled.status).toBe(429);
  expect(
    await tables.MessageConversationMembers.where({
      conversationId: den,
      userId: outsider,
    }).first()
  ).toBeNull();
});

test("only managers learn who is banned and a mixed request never partly adds a roster", async () => {
  const [banned, eligible] = await Promise.all([
    users.create(),
    users.create(),
  ]);
  await tables.MessageDenBans.create({
    bannedById: owner,
    conversationId: den,
    userId: banned,
  });
  await tables.Users.where({ id: banned }).updateFirst({ displayName: "" });
  await identity(eligible);
  await tables.Users.where({ id: eligible }).updateFirst({
    groupAddPolicy: "EVERYONE",
  });
  viewer = member;
  const privateResult = await invoke(add, { memberIds: [eligible, banned] });
  const privateBody = await privateResult.json();
  expect(privateResult.status).toBe(403);
  expect(privateBody.code).toBe("FORBIDDEN");
  expect(JSON.stringify(privateBody)).not.toContain(banned);

  viewer = owner;
  const denied = await invoke(add, { memberIds: [eligible, banned] });
  expect(denied.status).toBe(403);
  expect(await denied.json()).toMatchObject({
    code: "BANNED",
    error: expect.stringContaining(banned),
  });
  expect(
    await tables.MessageConversationMembers.where({
      conversationId: den,
      userId: eligible,
    }).first()
  ).toBeNull();
  const accepted = await invoke(add, { memberIds: [eligible] });
  expect(accepted.status).toBe(201);
});
