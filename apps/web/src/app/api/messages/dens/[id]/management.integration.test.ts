import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  DEN_BAN_REASON_MAX,
  closePrisma,
  consumeRateLimit,
  fromPrismaDateTime,
  keys,
  prisma,
  redis,
} from "@asm/db";
import { SQL } from "bun";

import type { DenRateLimitRule } from "@/lib/messages/den-rate-limit";
import {
  DEN_BAN_RATE_LIMIT,
  DEN_BANS_LIST_RATE_LIMIT,
  DEN_DISSOLVE_RATE_LIMIT,
  DEN_INVITE_ROTATE_RATE_LIMIT,
  DEN_INVITE_SHORT_CODE_ROTATE_RATE_LIMIT,
  DEN_LEAVE_RATE_LIMIT,
  DEN_REMOVE_MEMBER_RATE_LIMIT,
  DEN_ROLES_RATE_LIMIT,
} from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Den management tests");
const tables = prisma.orm.public;
const budgetRules = [
  DEN_BAN_RATE_LIMIT,
  DEN_BANS_LIST_RATE_LIMIT,
  DEN_DISSOLVE_RATE_LIMIT,
  DEN_INVITE_ROTATE_RATE_LIMIT,
  DEN_INVITE_SHORT_CODE_ROTATE_RATE_LIMIT,
  DEN_LEAVE_RATE_LIMIT,
  DEN_REMOVE_MEMBER_RATE_LIMIT,
  DEN_ROLES_RATE_LIMIT,
];
const rateKeys = new Set<string>();
let viewer: string | null;
let owner: string;
let elder: string;
let member: string;
let den: string;

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));

const { GET: listBans, POST: ban } = await import("./bans/route");
const { DELETE: unban } = await import("./bans/[userId]/route");
const { DELETE: remove } = await import("./members/[userId]/route");
const { POST: changeRole } = await import("./role/route");
const { POST: transfer } = await import("./transfer/route");
const { POST: rotateLink } = await import("./invite/route");
const { POST: rotateCode } = await import("./invite-code/route");
const { DELETE: dissolve, POST: leave } = await import("./leave/route");

beforeEach(async () => {
  [owner, elder, member] = await Promise.all([
    users.create(),
    users.create(),
    users.create(),
  ]);
  viewer = owner;
  ({ id: den } = await tables.MessageConversations.create({
    _type: "DEN",
    name: "A test den",
    ownerId: owner,
  }));
  await tables.MessageConversationMembers.createAll([
    { conversationId: den, role: "OWNER", userId: owner },
    { conversationId: den, role: "ADMIN", userId: elder },
    { conversationId: den, role: "MEMBER", userId: member },
  ]);
});
afterEach(async () => {
  if (rateKeys.size) {
    await redis.del(...rateKeys);
  }
  rateKeys.clear();
  await tables.MessageConversations.where({ id: den }).deleteAndCount();
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

const slidingKey = (rule: DenRateLimitRule, userId: string) =>
  `ratelimit:${rule.bucket}:${userId}:sliding`;

function recordRateKeys(userId: string) {
  for (const rule of budgetRules) {
    if (rule.window === "sliding") {
      rateKeys.add(slidingKey(rule, userId));
    } else {
      const window = Math.floor(Date.now() / (rule.windowSeconds * 1000));
      rateKeys.add(`ratelimit:${rule.bucket}:${userId}:${window}`);
      rateKeys.add(`ratelimit:${rule.bucket}:${userId}:${window + 1}`);
    }
  }
}

async function saturateSliding(rule: DenRateLimitRule, userId: string) {
  const now = Date.now();
  await redis.zadd(
    slidingKey(rule, userId),
    ...Array.from({ length: rule.limit }, (_, index) => [
      now,
      `seed-${index}`,
    ]).flat()
  );
}

function invoke(
  handler: (
    request: Request,
    context: { params: Promise<{ id: string; userId: string }> }
  ) => Promise<Response>,
  path: string,
  body?: unknown,
  id = den,
  target = member
) {
  if (viewer) {
    recordRateKeys(viewer);
  }
  let method = "POST";
  if (handler === listBans) {
    method = "GET";
  }
  if ([dissolve, unban, remove].some((operation) => operation === handler)) {
    method = "DELETE";
  }
  return handler(
    new Request(`http://localhost/api/messages/dens/${id}/${path}`, {
      body: body === undefined ? undefined : JSON.stringify(body),
      method,
    }),
    { params: Promise.resolve({ id, userId: target }) }
  );
}

const denRow = () => tables.MessageConversations.where({ id: den }).first();
const membership = (userId: string) =>
  tables.MessageConversationMembers.where({
    conversationId: den,
    userId,
  }).first();

test.each([
  {
    expiry: "inviteExpiresAt",
    handler: rotateLink,
    key: "inviteCode",
    path: "invite",
    rule: DEN_INVITE_ROTATE_RATE_LIMIT,
  },
  {
    expiry: "inviteShortCodeExpiresAt",
    handler: rotateCode,
    key: "inviteShortCode",
    path: "invite-code",
    rule: DEN_INVITE_SHORT_CODE_ROTATE_RATE_LIMIT,
  },
] as const)(
  "stores and rotates $path with the selected duration and preserves its own Redis budget",
  async ({ handler, key, expiry, path, rule }) => {
    const now = Date.now();
    const minted = await invoke(handler, path, { durationDays: 7 });
    expect(minted.status).toBe(200);
    const first = await minted.json();
    const stored = await denRow();
    expect(stored?.[key]).toBe(first[key]);
    if (!stored?.[expiry]) {
      throw new Error("Expected a persisted invite expiry");
    }
    expect(fromPrismaDateTime(stored[expiry]).toISOString()).toBe(
      first[expiry]
    );
    expect(Date.parse(first[expiry]) - now).toBeGreaterThanOrEqual(
      7 * 86_400_000
    );
    expect(Date.parse(first[expiry]) - now).toBeLessThan(7 * 86_400_000 + 5000);
    expect(await redis.zcard(slidingKey(rule, owner))).toBe(1);

    const absent = await invoke(handler, path);
    expect(absent.status).toBe(200);
    expect(await absent.json()).toMatchObject({ [expiry]: null, ok: true });
    const explicit = await invoke(handler, path, { durationDays: null });
    expect(explicit.status).toBe(200);
    const current = await explicit.json();
    expect(current).toMatchObject({ [expiry]: null, ok: true });
    expect(current[key]).not.toBe(first[key]);
    expect(await denRow()).toMatchObject({
      [expiry]: null,
      [key]: current[key],
    });
    expect(
      await tables.MessageConversationInviteCodes.where({
        code: first[key],
        conversationId: den,
      }).first()
    ).not.toBeNull();

    const invalid = await invoke(handler, path, { durationDays: 365 });
    expect(invalid.status).toBe(400);
    viewer = member;
    const forbidden = await invoke(handler, path, { durationDays: 7 });
    expect(forbidden.status).toBe(403);
    viewer = null;
    const guest = await invoke(handler, path, { durationDays: 7 });
    expect(guest.status).toBe(401);
    viewer = owner;
    await saturateSliding(rule, owner);
    const throttled = await invoke(handler, path, { durationDays: 7 });
    expect(throttled.status).toBe(429);
    expect(await denRow()).toMatchObject({ [key]: current[key] });
  }
);

test("a member leaves without dropping history and the owner passes the den to the elder", async () => {
  viewer = member;
  const depart = await invoke(leave, "leave");
  expect(depart.status).toBe(200);
  expect(await depart.json()).toMatchObject({ newOwnerId: null, ok: true });
  expect(await membership(member)).toMatchObject({ leftAt: expect.anything() });
  expect(DEN_LEAVE_RATE_LIMIT).toMatchObject({
    limit: 120,
    windowSeconds: 3600,
  });
  expect(await redis.zcard(slidingKey(DEN_LEAVE_RATE_LIMIT, member))).toBe(1);
  expect(
    await redis.exists(slidingKey(DEN_INVITE_ROTATE_RATE_LIMIT, member))
  ).toBe(0);

  viewer = owner;
  const handover = await invoke(leave, "leave");
  expect(handover.status).toBe(200);
  expect(await handover.json()).toMatchObject({ newOwnerId: elder, ok: true });
  expect(await denRow()).toMatchObject({ ownerId: elder });
  expect(await membership(elder)).toMatchObject({
    leftAt: null,
    role: "OWNER",
  });

  viewer = elder;
  const finalLeave = await invoke(leave, "leave");
  expect(finalLeave.status).toBe(200);
  expect(await finalLeave.json()).toMatchObject({ newOwnerId: null, ok: true });
  expect(await membership(elder)).toMatchObject({ leftAt: expect.anything() });
  expect(await denRow()).not.toBeNull();
});

test("leaving requires authentication and active membership and observes its Redis quota", async () => {
  viewer = null;
  const guest = await invoke(leave, "leave");
  expect(guest.status).toBe(401);
  viewer = await users.create();
  const outsider = await invoke(leave, "leave");
  expect(outsider.status).toBe(403);
  viewer = member;
  const missing = await invoke(leave, "leave", undefined, crypto.randomUUID());
  expect(missing.status).toBe(404);
  await saturateSliding(DEN_LEAVE_RATE_LIMIT, member);
  const throttled = await invoke(leave, "leave");
  expect(throttled.status).toBe(429);
  expect(await membership(member)).toMatchObject({ leftAt: null });
});

test("only an owner can dissolve a den, under the separate Redis quota", async () => {
  viewer = null;
  const guest = await invoke(dissolve, "leave");
  expect(guest.status).toBe(401);
  viewer = elder;
  const forbidden = await invoke(dissolve, "leave");
  expect(forbidden.status).toBe(403);
  expect(await forbidden.json()).toEqual({
    code: "FORBIDDEN",
    error: "Only the owner can do that",
  });
  viewer = owner;
  const rule = DEN_DISSOLVE_RATE_LIMIT;
  await Promise.all(
    Array.from({ length: rule.limit }, () =>
      consumeRateLimit({ ...rule, identifier: owner })
    )
  );
  const throttled = await invoke(dissolve, "leave");
  expect(throttled.status).toBe(429);
  expect(await denRow()).not.toBeNull();
  expect(await redis.exists(slidingKey(DEN_LEAVE_RATE_LIMIT, owner))).toBe(0);

  await redis.del(...[...rateKeys].filter((key) => key.includes(rule.bucket)));
  const removed = await invoke(dissolve, "leave");
  expect(removed.status).toBe(200);
  expect(await removed.json()).toEqual({ ok: true });
  expect(await denRow()).toBeNull();
});

test("a DM cannot be dissolved as a den", async () => {
  await tables.MessageConversations.where({ id: den }).updateFirst({
    _type: "DM",
  });
  const response = await invoke(dissolve, "leave");
  expect(response.status).toBe(409);
  expect(await denRow()).not.toBeNull();
});

const fixedKey = (rule: DenRateLimitRule, userId: string) =>
  `ratelimit:${rule.bucket}:${userId}:${Math.floor(Date.now() / (rule.windowSeconds * 1000))}`;

async function saturateFixed(rule: DenRateLimitRule, userId: string) {
  await redis.set(fixedKey(rule, userId), rule.limit, "EX", 65);
}

test("role changes and ownership transfer share one Redis quota and persist the resulting roster", async () => {
  const promotion = await invoke(changeRole, "role", {
    role: "ADMIN",
    userId: member,
  });
  expect(promotion.status).toBe(200);
  expect(await promotion.json()).toEqual({ ok: true, role: "ADMIN" });
  expect(await membership(member)).toMatchObject({ role: "ADMIN" });
  const demotion = await invoke(changeRole, "role", {
    role: "MEMBER",
    userId: member,
  });
  expect(demotion.status).toBe(200);
  expect(await demotion.json()).toEqual({ ok: true, role: "MEMBER" });
  expect(await membership(member)).toMatchObject({ role: "MEMBER" });
  const key = fixedKey(DEN_ROLES_RATE_LIMIT, owner);
  expect(await redis.get(key)).toBe("2");
  await saturateFixed(DEN_ROLES_RATE_LIMIT, owner);
  const [deniedRole, deniedTransfer] = await Promise.all([
    invoke(changeRole, "role", { role: "ADMIN", userId: member }),
    invoke(transfer, "transfer", { userId: member }),
  ]);
  expect([deniedRole.status, deniedTransfer.status]).toEqual([429, 429]);
  expect(await membership(member)).toMatchObject({ role: "MEMBER" });
  expect(await denRow()).toMatchObject({ ownerId: owner });

  await redis.del(key);
  const granted = await invoke(transfer, "transfer", { userId: member });
  expect(granted.status).toBe(200);
  expect(await granted.json()).toEqual({ ok: true });
  expect(await denRow()).toMatchObject({ ownerId: member });
  expect(await membership(owner)).toMatchObject({
    leftAt: null,
    role: "ADMIN",
  });
  expect(await membership(member)).toMatchObject({
    leftAt: null,
    role: "OWNER",
  });
  expect(await redis.get(key)).toBe("1");
});

test("role and ownership requests validate permissions and bodies before mutating state", async () => {
  viewer = null;
  const guests = await Promise.all([
    invoke(changeRole, "role"),
    invoke(transfer, "transfer"),
  ]);
  expect(guests.map(({ status }) => status)).toEqual([401, 401]);
  viewer = owner;
  const malformed = await Promise.all([
    invoke(changeRole, "role", null),
    invoke(changeRole, "role", { role: "OWNER", userId: member }),
    invoke(changeRole, "role", { role: "ADMIN", userId: "" }),
    invoke(transfer, "transfer", null),
    invoke(transfer, "transfer", { userId: "" }),
    invoke(transfer, "transfer", { userId: 123 }),
  ]);
  expect(malformed.map(({ status }) => status)).toEqual([
    400, 400, 400, 400, 400, 400,
  ]);
  expect(await redis.exists(fixedKey(DEN_ROLES_RATE_LIMIT, owner))).toBe(0);
  const outsider = await users.create();
  const rejected = await Promise.all([
    invoke(changeRole, "role", { role: "MEMBER", userId: owner }),
    invoke(changeRole, "role", { role: "ADMIN", userId: outsider }),
    invoke(transfer, "transfer", { userId: owner }),
    invoke(transfer, "transfer", { userId: outsider }),
  ]);
  expect(rejected.map(({ status }) => status)).toEqual([409, 404, 409, 404]);
  viewer = elder;
  const forbidden = await Promise.all([
    invoke(changeRole, "role", { role: "ADMIN", userId: member }),
    invoke(transfer, "transfer", { userId: member }),
  ]);
  expect(forbidden.map(({ status }) => status)).toEqual([403, 403]);
  expect(await forbidden[1].json()).toMatchObject({
    code: "FORBIDDEN",
    error: "Only the owner can do that",
  });
});

test("a database error rolls back ownership transfer and is hidden from the response", async () => {
  await using sql = new SQL(keys.DATABASE_URL);
  const constraint = `reject_owner_${member.replaceAll("-", "")}`;
  await sql.unsafe(
    `ALTER TABLE message_conversations ADD CONSTRAINT "${constraint}" CHECK ("ownerId" <> '${member}') NOT VALID`
  );
  try {
    const response = await invoke(transfer, "transfer", { userId: member });
    expect(response.status).toBe(500);
    const body = await response.text();
    expect(body).not.toContain(constraint);
    expect(await denRow()).toMatchObject({ ownerId: owner });
    expect(await membership(owner)).toMatchObject({ role: "OWNER" });
    expect(await membership(member)).toMatchObject({ role: "MEMBER" });
  } finally {
    await sql.unsafe(
      `ALTER TABLE message_conversations DROP CONSTRAINT "${constraint}"`
    );
  }
});

const banRow = (userId = member) =>
  tables.MessageDenBans.where({ conversationId: den, userId }).first();

test("a ban removes access, lists current identities and uses the same quota as unban", async () => {
  const reason = "x".repeat(DEN_BAN_REASON_MAX);
  const banned = await invoke(ban, "bans", {
    reason: `  ${reason}extra  `,
    userId: member,
  });
  expect(banned.status).toBe(201);
  expect(await banned.json()).toEqual({ ok: true });
  expect(await banRow()).toMatchObject({ bannedById: owner, reason });
  expect(await membership(member)).toMatchObject({ leftAt: expect.anything() });
  await tables.Users.where({ id: member }).updateFirst({
    displayName: "Current display name",
  });

  const listed = await invoke(listBans, "bans");
  expect(listed.status).toBe(200);
  expect(await listed.json()).toEqual({
    bans: [
      expect.objectContaining({
        bannedById: owner,
        displayName: "Current display name",
        id: member,
        reason,
      }),
    ],
  });
  const mutationKey = fixedKey(DEN_BAN_RATE_LIMIT, owner);
  const listKey = fixedKey(DEN_BANS_LIST_RATE_LIMIT, owner);
  expect(await redis.mget(mutationKey, listKey)).toEqual(["1", "1"]);

  await saturateFixed(DEN_BAN_RATE_LIMIT, owner);
  const denied = await invoke(unban, `bans/${member}`);
  expect(denied.status).toBe(429);
  expect(await banRow()).not.toBeNull();
  const listWithExhaustedWrites = await invoke(listBans, "bans");
  expect(listWithExhaustedWrites.status).toBe(200);
  await saturateFixed(DEN_BANS_LIST_RATE_LIMIT, owner);
  const deniedList = await invoke(listBans, "bans");
  expect(deniedList.status).toBe(429);

  await redis.del(mutationKey);
  const lift = await invoke(unban, `bans/${member}`);
  const repeat = await invoke(unban, `bans/${member}`);
  expect([lift.status, repeat.status]).toEqual([204, 204]);
  expect(await banRow()).toBeNull();
  expect(await membership(member)).toMatchObject({ leftAt: expect.anything() });
  expect(await redis.get(mutationKey)).toBe("2");

  const blank = await invoke(ban, "bans", { reason: " \t ", userId: member });
  expect(blank.status).toBe(201);
  expect(await banRow()).toMatchObject({ reason: null });
});

test("ban routes enforce authentication, manager and target restrictions", async () => {
  viewer = null;
  const guest = await Promise.all([
    invoke(listBans, "bans"),
    invoke(ban, "bans", { userId: member }),
    invoke(unban, `bans/${member}`),
  ]);
  expect(guest.map(({ status }) => status)).toEqual([401, 401, 401]);
  viewer = owner;
  const invalid = await Promise.all([
    invoke(ban, "bans", {}),
    invoke(ban, "bans", { reason: 123, userId: member }),
  ]);
  expect(invalid.map(({ status }) => status)).toEqual([400, 400]);
  const self = await invoke(ban, "bans", { userId: owner });
  expect(self.status).toBe(409);
  const missing = await invoke(ban, "bans", { userId: await users.create() });
  expect(missing.status).toBe(404);
  const missingDen = await invoke(
    unban,
    `bans/${member}`,
    undefined,
    crypto.randomUUID()
  );
  expect(missingDen.status).toBe(404);
  viewer = elder;
  const protectedOwner = await invoke(ban, "bans", { userId: owner });
  expect(protectedOwner.status).toBe(403);
  viewer = member;
  const forbidden = await Promise.all([
    invoke(listBans, "bans"),
    invoke(ban, "bans", { userId: elder }),
    invoke(unban, `bans/${elder}`),
  ]);
  expect(forbidden.map(({ status }) => status)).toEqual([403, 403, 403]);
  viewer = owner;
  await saturateFixed(DEN_BAN_RATE_LIMIT, owner);
  const throttled = await invoke(ban, "bans", { userId: member });
  expect(throttled.status).toBe(429);
  expect(await banRow()).toBeNull();
});

test("ban routes hide PostgreSQL errors and keep membership intact", async () => {
  await using sql = new SQL(keys.DATABASE_URL);
  await sql`ALTER TABLE message_den_bans RENAME TO message_den_bans_unavailable`;
  try {
    const failed = await Promise.all([
      invoke(listBans, "bans"),
      invoke(ban, "bans", { userId: member }),
      invoke(unban, `bans/${member}`),
    ]);
    expect(failed.map(({ status }) => status)).toEqual([500, 500, 500]);
    const responses = await Promise.all(
      failed.map((response) => response.text())
    );
    expect(responses.join(" ")).not.toContain("message_den_bans");
    expect(await membership(member)).toMatchObject({ leftAt: null });
  } finally {
    await sql`ALTER TABLE message_den_bans_unavailable RENAME TO message_den_bans`;
  }
});

test("removal requires management access and has its own Redis quota", async () => {
  viewer = null;
  const guest = await invoke(remove, `members/${member}`);
  expect(guest.status).toBe(401);
  viewer = elder;
  const own = await invoke(remove, `members/${elder}`, undefined, den, elder);
  const protectedOwner = await invoke(
    remove,
    `members/${owner}`,
    undefined,
    den,
    owner
  );
  const missing = await invoke(
    remove,
    "members/missing",
    undefined,
    den,
    crypto.randomUUID()
  );
  expect([own.status, protectedOwner.status, missing.status]).toEqual([
    409, 403, 404,
  ]);
  const key = fixedKey(DEN_REMOVE_MEMBER_RATE_LIMIT, elder);
  expect(await redis.get(key)).toBe("3");
  await saturateFixed(DEN_REMOVE_MEMBER_RATE_LIMIT, elder);
  const throttled = await invoke(remove, `members/${member}`);
  expect(throttled.status).toBe(429);
  expect(await membership(member)).toMatchObject({ leftAt: null });
  await redis.del(key);
  const removed = await invoke(remove, `members/${member}`);
  expect(removed.status).toBe(200);
  expect(await removed.json()).toEqual({ ok: true });
  expect(await membership(member)).toMatchObject({ leftAt: expect.anything() });
  expect(await banRow()).toBeNull();
});

test("a PostgreSQL rejection keeps a removal eligible for retry", async () => {
  await using sql = new SQL(keys.DATABASE_URL);
  const constraint = `reject_removal_${member.replaceAll("-", "")}`;
  await sql.unsafe(
    `ALTER TABLE message_conversation_members ADD CONSTRAINT "${constraint}" CHECK ("userId" <> '${member}' OR "leftAt" IS NULL) NOT VALID`
  );
  try {
    const response = await invoke(remove, `members/${member}`);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain(constraint);
    expect(await membership(member)).toMatchObject({ leftAt: null });
  } finally {
    await sql.unsafe(
      `ALTER TABLE message_conversation_members DROP CONSTRAINT "${constraint}"`
    );
  }
  const retry = await invoke(remove, `members/${member}`);
  expect(retry.status).toBe(200);
});
