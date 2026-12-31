import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  toPrismaDateTime,
  consumeRateLimit,
  closePrisma,
  DEN_LIMITS,
  rawExecute,
  prisma,
  redis,
} from "@asm/db";

import {
  DEN_JOIN_PREVIEW_RATE_LIMIT,
  DEN_JOIN_RATE_LIMIT,
  denJoinPreviewIdentifier,
} from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

import hideDens from "./test-sql/hide-dens.sql" with { type: "text" };
import restoreDens from "./test-sql/restore-dens.sql" with { type: "text" };

// Service-backed coverage for the den invite door.
// Verify disclosure, membership, capacity, and budgets against disposable services.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run den join integration tests with bun run test --integration."
  );
}

const users = disposableUsers("Den join tests");
const tables = prisma.orm.public;
let viewer: string | null;
let owner: string;
let newcomer: string;
let denId: string;
let linkCode: string;
const rateKeys = new Set<string>();

function previewBucketKey(bucket: string, identifier: string): string {
  const window = Math.floor(Date.now() / 1000 / 3600);
  return `ratelimit:${bucket}:${identifier}:${window}`;
}

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { GET, POST } = await import("./route");

function identity(userId: string) {
  return tables.MessageIdentities.create({
    encryptedPrivateKey: "encrypted",
    kdfIterations: 600_000,
    publicKey: `public-key:${userId}`,
    salt: "salt",
    userId,
  });
}

beforeEach(async () => {
  [owner, newcomer] = await Promise.all([users.create(), users.create()]);
  await Promise.all([identity(owner), identity(newcomer)]);
  viewer = null;
  linkCode = crypto.randomUUID().replaceAll("-", "").slice(0, 12).toLowerCase();
  ({ id: denId } = await tables.MessageConversations.create({
    _type: "DEN",
    inviteCode: linkCode,
    inviteDurationDays: 7,
    inviteExpiresAt: toPrismaDateTime(
      new Date(Date.now() + 7 * 24 * 60 * 60_000)
    ),
    name: "Game night",
    ownerId: owner,
  }));
  await tables.MessageConversationMembers.create({
    conversationId: denId,
    role: "OWNER",
    userId: owner,
  });
});

afterEach(async () => {
  if (rateKeys.size > 0) {
    await redis.del(...rateKeys);
  }
  rateKeys.clear();
  await tables.MessageConversations.where({ id: denId }).deleteAndCount();
  await users.clean();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function previewRequest(code = linkCode, address = "198.51.100.57") {
  const headers = { "cf-connecting-ip": address };
  const identifier = denJoinPreviewIdentifier(
    new Headers(headers),
    viewer ?? undefined
  );
  rateKeys.add(
    previewBucketKey(DEN_JOIN_PREVIEW_RATE_LIMIT.bucket, identifier)
  );
  return GET(
    new Request(`http://localhost:3000/api/messages/dens/join/${code}`, {
      headers,
    }),
    {
      params: Promise.resolve({ code }),
    }
  );
}

function joinRequest(code = linkCode) {
  if (viewer) {
    rateKeys.add(previewBucketKey(DEN_JOIN_RATE_LIMIT.bucket, viewer));
  }
  return POST(
    new Request(`http://localhost:3000/api/messages/dens/join/${code}`, {
      method: "POST",
    }),
    { params: Promise.resolve({ code }) }
  );
}

test("previews a live link without a session and without a roster", async () => {
  const response = await previewRequest();
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    den: Record<string, unknown>;
    isBanned: boolean;
    isMember: boolean;
  };
  expect(body.den).toMatchObject({
    id: denId,
    memberCount: 1,
    name: "Game night",
  });
  expect(body.isMember).toBe(false);
  expect(JSON.stringify(body)).not.toContain("inviteCode");
});

test("tells a signed-in member they are inside and a stranger they are not", async () => {
  viewer = owner;
  const insideResponse = await previewRequest();
  const inside = (await insideResponse.json()) as {
    isMember: boolean;
  };
  expect(inside.isMember).toBe(true);
  viewer = newcomer;
  const outsideResponse = await previewRequest();
  const outside = (await outsideResponse.json()) as {
    isMember: boolean;
  };
  expect(outside.isMember).toBe(false);
});

test("404s an unknown code and matches a never-issued code byte-for-byte", async () => {
  const unknown = await previewRequest("zzzzzzzzzzzz");
  expect(unknown.status).toBe(404);
  const never = await previewRequest("qqqqqqqqqqqq");
  const unknownText = await unknown.text();
  const neverText = await never.text();
  expect(unknownText).toBe(neverText);
});

test("201s a real join and 200s a re-opened link", async () => {
  viewer = newcomer;
  const joined = await joinRequest();
  expect(joined.status).toBe(201);
  expect(await joined.json()).toEqual({
    alreadyMember: false,
    conversationId: denId,
    ok: true,
  });
  const member = await tables.MessageConversationMembers.where({
    conversationId: denId,
    userId: newcomer,
  }).first();
  expect(member).not.toBeNull();
  const reopened = await joinRequest();
  expect(reopened.status).toBe(200);
  expect(await reopened.json()).toEqual({
    alreadyMember: true,
    conversationId: denId,
    ok: true,
  });
});

test("refuses a member with no message identity before writing", async () => {
  const bare = await users.create();
  viewer = bare;
  const response = await joinRequest();
  expect(response.status).toBe(409);
  const member = await tables.MessageConversationMembers.where({
    conversationId: denId,
    userId: bare,
  }).first();
  expect(member).toBeNull();
});

test("429s a saturated preview budget from real Redis without a lookup", async () => {
  const identifier = `u:${newcomer}`;
  const window = Math.floor(Date.now() / 1000 / 3600);
  for (let i = 0; i < DEN_JOIN_PREVIEW_RATE_LIMIT.limit; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential fills keep the fixed-window count exact
    await consumeRateLimit({
      bucket: DEN_JOIN_PREVIEW_RATE_LIMIT.bucket,
      identifier,
      limit: DEN_JOIN_PREVIEW_RATE_LIMIT.limit,
      windowSeconds: DEN_JOIN_PREVIEW_RATE_LIMIT.windowSeconds,
    });
  }
  rateKeys.add(
    `ratelimit:${DEN_JOIN_PREVIEW_RATE_LIMIT.bucket}:${identifier}:${window}`
  );
  viewer = newcomer;
  const denied = await previewRequest();
  expect(denied.status).toBe(429);
});

test("429s a saturated join budget from real Redis without writing", async () => {
  const identifier = newcomer;
  const window = Math.floor(Date.now() / 1000 / 3600);
  for (let i = 0; i < DEN_JOIN_RATE_LIMIT.limit; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential fills keep the fixed-window count exact
    await consumeRateLimit({
      bucket: DEN_JOIN_RATE_LIMIT.bucket,
      identifier,
      limit: DEN_JOIN_RATE_LIMIT.limit,
      windowSeconds: DEN_JOIN_RATE_LIMIT.windowSeconds,
    });
  }
  rateKeys.add(
    `ratelimit:${DEN_JOIN_RATE_LIMIT.bucket}:${identifier}:${window}`
  );
  viewer = newcomer;
  const denied = await joinRequest();
  expect(denied.status).toBe(429);
  const member = await tables.MessageConversationMembers.where({
    conversationId: denId,
    userId: newcomer,
  }).first();
  expect(member).toBeNull();
});

test("short codes hide the den from guests and join a signed-in reader", async () => {
  const code = crypto.randomUUID().slice(0, 6).toUpperCase();
  await tables.MessageConversations.where({ id: denId }).updateFirst({
    inviteShortCode: code,
    inviteShortCodeExpiresAt: toPrismaDateTime(new Date(Date.now() + 60_000)),
  });
  viewer = null;
  const guest = await previewRequest(code.toLowerCase());
  const shortKey = previewBucketKey(
    DEN_JOIN_PREVIEW_RATE_LIMIT.bucket,
    denJoinPreviewIdentifier(
      new Headers({ "cf-connecting-ip": "198.51.100.57" })
    )
  );
  expect(await redis.get(shortKey)).toBeNull();
  const unknown = await previewRequest("ZZZZZZ");
  expect(guest.status).toBe(404);
  expect(await guest.text()).toBe(await unknown.text());
  viewer = newcomer;
  const identified = await previewRequest(code);
  expect(identified.status).toBe(200);
  const invalid = await joinRequest("ZZZZZZ");
  expect(invalid.status).toBe(404);
  const joined = await joinRequest(code);
  expect(joined.status).toBe(201);
});

test("a retired code has a limited preview and cannot create membership", async () => {
  const retired = crypto.randomUUID().replaceAll("-", "").slice(0, 12);
  await tables.MessageConversationInviteCodes.create({
    code: retired,
    conversationId: denId,
    retiredAt: toPrismaDateTime(new Date()),
  });
  viewer = newcomer;
  const preview = await previewRequest(retired);
  expect(preview.status).toBe(200);
  const detail = await preview.json();
  expect(detail).toMatchObject({
    den: { id: denId, ownerId: owner },
    expired: true,
    isMember: false,
  });
  expect(detail.den).not.toHaveProperty("avatarMediaId");
  const denied = await joinRequest(retired);
  const unknown = await joinRequest("zzzzzzzzzzzz");
  expect(denied.status).toBe(404);
  expect(await denied.text()).toBe(await unknown.text());
});

test("the live preview reports a stored ban only for the restricted account", async () => {
  await tables.MessageDenBans.create({
    bannedById: owner,
    conversationId: denId,
    userId: newcomer,
  });
  viewer = newcomer;
  const banned = await previewRequest();
  expect(await banned.json()).toMatchObject({
    isBanned: true,
    isMember: false,
  });
  const denied = await joinRequest();
  expect(denied.status).toBe(403);
  viewer = owner;
  const inside = await previewRequest();
  expect(await inside.json()).toMatchObject({
    isBanned: false,
    isMember: true,
  });
});

test("live previews expose only the Den image and the four preview facts", async () => {
  const initial = await previewRequest();
  expect(await initial.json()).toEqual({
    den: { avatarMediaId: null, id: denId, memberCount: 1, name: "Game night" },
    isBanned: false,
    isMember: false,
  });
  const image = await tables.PostMedia.create({
    _type: "IMAGE",
    mimeType: "image/png",
    status: "READY",
    url: "https://fixture.example.test/avatar.png",
    userId: owner,
  });
  try {
    await tables.MessageConversations.where({ id: denId }).updateFirst({
      avatarMediaId: image.id,
    });
    const result = await previewRequest();
    expect(await result.json()).toEqual({
      den: {
        avatarMediaId: image.id,
        id: denId,
        memberCount: 1,
        name: "Game night",
      },
      isBanned: false,
      isMember: false,
    });
  } finally {
    await tables.PostMedia.where({ id: image.id }).deleteAndCount();
  }
});

test("retired previews distinguish active and departed readers without disclosing guest membership", async () => {
  const retired = crypto.randomUUID().replaceAll("-", "").slice(0, 12);
  await tables.MessageConversationInviteCodes.create({
    code: retired,
    conversationId: denId,
    retiredAt: toPrismaDateTime(new Date()),
  });
  viewer = newcomer;
  const joined = await joinRequest();
  expect(joined.status).toBe(201);
  const active = await previewRequest(retired);
  expect(await active.json()).toEqual({
    den: { id: denId, memberCount: 2, name: "Game night", ownerId: owner },
    expired: true,
    isMember: true,
  });
  viewer = null;
  const guest = await previewRequest(retired);
  expect(await guest.json()).toMatchObject({ expired: true, isMember: false });
  await tables.MessageConversationMembers.where({
    conversationId: denId,
    userId: newcomer,
  }).updateFirst({ leftAt: toPrismaDateTime(new Date()) });
  viewer = newcomer;
  const departed = await previewRequest();
  expect(await departed.json()).toMatchObject({
    den: { memberCount: 1 },
    isMember: false,
  });
  await tables.MessageConversations.where({ id: denId }).updateFirst({
    ownerId: null,
  });
  const orphaned = await previewRequest(retired);
  expect(await orphaned.json()).toEqual({
    den: { id: denId, memberCount: 1, name: "Game night", ownerId: null },
    expired: true,
    isMember: false,
  });
});

test("a full Den and an unknown link produce byte-identical refusals", async () => {
  const filler = Array.from({ length: DEN_LIMITS.membersMax - 1 }, () =>
    crypto.randomUUID()
  );
  await tables.Users.createAll(
    filler.map((id) => ({ displayName: "Capacity fixture", id, username: id }))
  );
  try {
    await tables.MessageConversationMembers.createAll(
      filler.map((userId) => ({
        conversationId: denId,
        role: "MEMBER",
        userId,
      }))
    );
    viewer = newcomer;
    const preview = await previewRequest();
    expect(await preview.json()).toMatchObject({
      den: { memberCount: DEN_LIMITS.membersMax },
    });
    const full = await joinRequest();
    const dead = await joinRequest("zzzzzzzzzzzz");
    expect(full.status).toBe(404);
    expect(dead.status).toBe(404);
    expect(await full.text()).toBe(await dead.text());
    expect(
      await tables.MessageConversationMembers.where({
        conversationId: denId,
        userId: newcomer,
      }).first()
    ).toBeNull();
  } finally {
    await tables.Users.where((row) => row.id.in(filler)).deleteAndCount();
  }
});

test("preview budgets are keyed by ingress for guests and account for signed-in readers", async () => {
  const unauthorized = await joinRequest();
  expect(unauthorized.status).toBe(401);
  const guest = await previewRequest(linkCode, "198.51.100.58");
  expect(guest.status).toBe(200);
  viewer = newcomer;
  const signedIn = await previewRequest(linkCode, "198.51.100.59");
  expect(signedIn.status).toBe(200);
  const signedInAgain = await previewRequest(linkCode, "198.51.100.60");
  expect(signedInAgain.status).toBe(200);
  const guestKey = previewBucketKey(
    DEN_JOIN_PREVIEW_RATE_LIMIT.bucket,
    denJoinPreviewIdentifier(
      new Headers({ "cf-connecting-ip": "198.51.100.58" })
    )
  );
  const userKey = previewBucketKey(
    DEN_JOIN_PREVIEW_RATE_LIMIT.bucket,
    `u:${newcomer}`
  );
  expect(await redis.get(guestKey)).toBe("1");
  expect(await redis.get(userKey)).toBe("2");
  expect(
    await redis.get(previewBucketKey(DEN_JOIN_RATE_LIMIT.bucket, newcomer))
  ).toBeNull();
});

test("a PostgreSQL join query failure is distinguishable from an invalid code", async () => {
  viewer = newcomer;
  await rawExecute(hideDens);
  try {
    const failed = await joinRequest();
    expect(failed.status).toBe(500);
  } finally {
    await rawExecute(restoreDens);
  }
  expect(
    await tables.MessageConversationMembers.where({
      conversationId: denId,
      userId: newcomer,
    }).first()
  ).toBeNull();
  const recovered = await joinRequest();
  expect(recovered.status).toBe(201);
});
