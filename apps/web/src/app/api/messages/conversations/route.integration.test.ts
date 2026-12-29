import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import * as databaseExports from "@asm/db";
import {
  closePrisma,
  consumeRateLimitSliding,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";
import * as messageExports from "@asm/messages";

import {
  DEN_CREATE_RATE_LIMIT,
  DEN_DM_CREATE_RATE_LIMIT,
} from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

// Service-backed coverage for POST/GET /api/messages/conversations.
// Verify inbox reads, invite redaction, and creation against disposable services.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run conversations integration tests with bun run test --integration."
  );
}

const users = disposableUsers("Conversations route tests");
const tables = prisma.orm.public;
let viewer: string | null;
let peer: string;
let account: string;
const dmBudget = (id: string) =>
  `ratelimit:${DEN_DM_CREATE_RATE_LIMIT.bucket}:${id}:sliding`;
const createBudget = (id: string) => {
  const window = Math.floor(
    Date.now() / (1000 * DEN_CREATE_RATE_LIMIT.windowSeconds)
  );
  return `ratelimit:${DEN_CREATE_RATE_LIMIT.bucket}:${id}:${window}`;
};

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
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
  viewer = await users.create();
  account = viewer;
  peer = await users.create();
  await Promise.all([identity(viewer), identity(peer)]);
  await tables.Follows.create({ followerId: viewer, followingId: peer });
});

afterEach(async () => {
  if (viewer) {
    await redis.del(dmBudget(viewer), createBudget(viewer));
  }
  if (peer) {
    await redis.del(dmBudget(peer), createBudget(peer));
  }
  // Remove any conversations this viewer or peer belongs to.
  const memberships = await tables.MessageConversationMembers.where((row) =>
    row.userId.in([account, peer])
  ).all();
  const ids = [...new Set(memberships.map((m) => m.conversationId))];
  for (const id of ids) {
    // oxlint-disable-next-line no-await-in-loop -- cleanup is sequential by design
    await tables.MessageConversations.where({ id }).deleteAndCount();
  }
  await tables.Follows.where((row) =>
    row.followerId.in([account, peer])
  ).deleteAndCount();
  await users.clean();
  viewer = null;
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function postDm(recipientId: string) {
  return POST(
    new Request("http://localhost:3000/api/messages/conversations", {
      body: JSON.stringify({ recipientId }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    })
  );
}

test("requires auth and validates the recipient", async () => {
  viewer = null;
  const guest = await postDm(peer);
  expect(guest.status).toBe(401);
  viewer = await users.create();
  await identity(viewer);
  const forbidden = await postDm(peer);
  expect(forbidden.status).toBe(403);
});

test("creates a DM when none exists and reports the roster counter", async () => {
  const response = await postDm(peer);
  expect(response.status).toBe(201);
  const body = (await response.json()) as {
    conversation: { id: string; membershipSeq: number; pairKey?: string };
    isNew: boolean;
  };
  expect(body.isNew).toBe(true);
  expect(body.conversation.membershipSeq).toBeGreaterThanOrEqual(0);
  const stored = await tables.MessageConversations.where({
    id: body.conversation.id,
  }).first();
  expect(stored?.pairKey).toBe([viewer as string, peer].toSorted().join(":"));
  expect(await redis.zcard(dmBudget(viewer as string))).toBe(1);
});

test("returns the existing DM on create-or-find", async () => {
  const first = await postDm(peer);
  expect(first.status).toBe(201);
  const second = await postDm(peer);
  expect(second.status).toBe(200);
  const firstBody = (await first.json()) as { conversation: { id: string } };
  const secondBody = (await second.json()) as { conversation: { id: string } };
  expect(secondBody.conversation.id).toBe(firstBody.conversation.id);
});

test("429s a saturated DM budget before touching the recipient", async () => {
  const attempts = await Promise.all(
    Array.from({ length: DEN_DM_CREATE_RATE_LIMIT.limit }, () =>
      consumeRateLimitSliding({
        ...DEN_DM_CREATE_RATE_LIMIT,
        identifier: viewer as string,
      })
    )
  );
  expect(attempts.every(({ allowed }) => allowed)).toBe(true);
  const denied = await postDm(peer);
  expect(denied.status).toBe(429);
  expect(Number(denied.headers.get("retry-after"))).toBeGreaterThan(0);
});

test("a den create does not spend the DM budget", () => {
  expect(DEN_CREATE_RATE_LIMIT.bucket).not.toBe(
    DEN_DM_CREATE_RATE_LIMIT.bucket
  );
});

test("lists only visible threads and hides a blocked DM", async () => {
  const createdResponse = await postDm(peer);
  const created = (await createdResponse.json()) as {
    conversation: { id: string };
  };
  await tables.Messages.create({
    ciphertext: "hello",
    conversationId: created.conversation.id,
    iv: "iv",
    ratchetIndex: 0,
    senderId: peer,
  });
  const listed = await GET(
    new Request("http://localhost:3000/api/messages/conversations")
  );
  expect(listed.status).toBe(200);
  const body = (await listed.json()) as {
    items: { conversation: { id: string } }[];
  };
  expect(body.items.map((item) => item.conversation.id)).toContain(
    created.conversation.id
  );
  expect(body.items[0]).not.toHaveProperty("shareScore");
  const ranked = async () => {
    const response = await GET(
      new Request("http://localhost/api/messages/conversations?share=1")
    );
    expect(response.status).toBe(200);
    return (await response.json()) as { items: { shareScore: number }[] };
  };
  const scoring = spyOn(messageExports, "shareScore").mockImplementationOnce(
    () => {
      throw new Error("Ranking unavailable");
    }
  );
  try {
    const fallback = await ranked();
    expect(scoring).toHaveBeenCalled();
    expect(fallback.items).toEqual(body.items);
  } finally {
    scoring.mockRestore();
  }
  const before = await ranked();
  await tables.Messages.create({
    ciphertext: "outgoing",
    conversationId: created.conversation.id,
    iv: "iv2",
    ratchetIndex: 0,
    senderId: account,
  });
  const after = await ranked();
  expect(after.items[0]?.shareScore).toBeGreaterThan(
    before.items[0]?.shareScore ?? 1
  );
  await tables.Blocks.create({ blockedId: peer, blockerId: viewer as string });
  const hiddenResponse = await GET(
    new Request("http://localhost:3000/api/messages/conversations")
  );
  const hidden = (await hiddenResponse.json()) as { items: unknown[] };
  expect(hidden.items).toEqual([]);
  const blocked = await ranked();
  expect(blocked.items).toEqual([]);
});

const read = () =>
  GET(new Request("http://localhost/api/messages/conversations"));

test("an empty DM stays out of the inbox while a stored den is listed with its invite redacted", async () => {
  const direct = await postDm(peer);
  expect(direct.status).toBe(201);
  const created = await direct.json();
  const den = await tables.MessageConversations.create({
    _type: "DEN",
    inviteCode: crypto.randomUUID(),
    membershipSeq: 4,
    name: "Inbox fixture",
    ownerId: peer,
  });
  await tables.MessageConversationMembers.createAll([
    { conversationId: den.id, role: "MEMBER", userId: account },
    { conversationId: den.id, role: "OWNER", userId: peer },
  ]);
  const listed = await read();
  const { items } = await listed.json();
  expect(items).toHaveLength(1);
  expect(items[0].conversation).toMatchObject({ id: den.id, membershipSeq: 4 });
  expect(items[0].conversation.inviteCode ?? null).toBeNull();

  await tables.Messages.create({
    ciphertext: "visible now",
    conversationId: created.conversation.id,
    iv: "iv",
    ratchetIndex: 0,
    senderId: peer,
  });
  viewer = peer;
  const ownerView = await read();
  const { items: ownerItems } = await ownerView.json();
  expect(
    ownerItems.map(
      (item: { conversation: { id: string } }) => item.conversation.id
    )
  ).toContain(created.conversation.id);
  expect(
    ownerItems.find(
      (item: { conversation: { id: string } }) =>
        item.conversation.id === den.id
    )?.conversation.inviteCode
  ).toBe(den.inviteCode);
});

function postDen(body: Record<string, unknown> = {}) {
  return POST(
    new Request("http://localhost:3000/api/messages/conversations", {
      body: JSON.stringify({
        memberIds: [peer],
        name: "Study group",
        type: "DEN",
        ...body,
      }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    })
  );
}

async function readInbox() {
  const result = await GET(
    new Request("http://localhost/api/messages/conversations")
  );
  expect(result.status).toBe(200);
  const payload = (await result.json()) as {
    items: {
      conversation: { id: string; inviteCode?: string };
      lastMessage: { id: string } | null;
      unreadCount: number;
    }[];
  };
  return payload.items;
}

test("DM creation checks the recipient, follow relationship, identities and blocks", async () => {
  const self = await postDm(account);
  expect(self.status).toBe(400);
  const empty = await postDm("");
  expect(empty.status).toBe(400);
  const unknown = await postDm(crypto.randomUUID());
  expect(unknown.status).toBe(404);
  await tables.MessageIdentities.where({ userId: peer }).deleteAndCount();
  const withoutPeerKey = await postDm(peer);
  expect(withoutPeerKey.status).toBe(409);
  await identity(peer);
  await tables.MessageIdentities.where({ userId: account }).deleteAndCount();
  const withoutOwnKey = await postDm(peer);
  expect(withoutOwnKey.status).toBe(409);
  await identity(account);
  await tables.Blocks.create({ blockedId: account, blockerId: peer });
  const blocked = await postDm(peer);
  expect(blocked.status).toBe(403);
  expect(
    await tables.MessageConversationMembers.where({ userId: account }).all()
  ).toEqual([]);
});

test.each(["no avatar", "bound avatar", "concurrent claim"] as const)(
  "a Den is created with %s and a separate creation budget",
  async (scenario) => {
    await tables.Follows.create({ followerId: peer, followingId: account });
    const avatar =
      scenario === "no avatar"
        ? null
        : await tables.PostMedia.create({
            _type: "IMAGE",
            mimeType: "image/png",
            status: "READY",
            url: "https://fixture.example.test/den.png",
            userId: account,
          });
    const create = databaseExports.createDen;
    const gate = spyOn(databaseExports, "createDen").mockImplementation(
      async (input) => {
        const den = await create(input);
        if (avatar && scenario === "concurrent claim") {
          await tables.PostMedia.where({ id: avatar.id }).updateFirst({
            userId: peer,
          });
        }
        return den;
      }
    );
    try {
      const response = await postDen(
        avatar ? { avatarMediaId: avatar.id } : {}
      );
      expect(response.status).toBe(201);
      const result = await response.json();
      expect(result.inviteCode).toBeString();
      expect(result.inviteShortCode).toBeString();
      expect(
        await tables.MessageConversations.where({
          id: result.conversation.id,
        }).first()
      ).toMatchObject({ avatarMediaId: avatar?.id ?? null });
      if (avatar) {
        expect(
          await tables.PostMedia.where({ id: avatar.id }).first()
        ).toMatchObject({
          messageConversationId:
            scenario === "bound avatar" ? result.conversation.id : null,
        });
      }
      expect(await redis.get(createBudget(account))).toBe("1");
      expect(await redis.zcard(dmBudget(account))).toBe(0);
      await readInbox();
      expect(await redis.get(createBudget(account))).toBe("1");
      expect(await redis.zcard(dmBudget(account))).toBe(0);
    } finally {
      gate.mockRestore();
      if (avatar) {
        await tables.PostMedia.where({ id: avatar.id }).deleteAndCount();
      }
    }
  }
);

test("a blocked DM is hidden from either reader while their Den remains visible with manager-only invites", async () => {
  const dmResponse = await postDm(peer);
  const dm = await dmResponse.json();
  expect(dmResponse.status).toBe(201);
  const den = await tables.MessageConversations.create({
    _type: "DEN",
    inviteCode: crypto.randomUUID(),
    name: "Shared Den",
    ownerId: peer,
  });
  await tables.MessageConversationMembers.createAll([
    { conversationId: den.id, role: "ADMIN", userId: account },
    { conversationId: den.id, role: "OWNER", userId: peer },
  ]);
  await tables.Messages.create({
    ciphertext: "dm preview",
    conversationId: dm.conversation.id,
    iv: "iv",
    senderId: peer,
  });
  await tables.Blocks.create({ blockedId: peer, blockerId: account });
  const adminItems = await readInbox();
  expect(adminItems.map(({ conversation }) => conversation.id)).toEqual([
    den.id,
  ]);
  expect(adminItems.at(0)?.conversation.inviteCode).toBe(den.inviteCode);
  viewer = peer;
  const ownerItems = await readInbox();
  expect(ownerItems.map(({ conversation }) => conversation.id)).toEqual([
    den.id,
  ]);
  expect(ownerItems.at(0)?.conversation.inviteCode).toBe(den.inviteCode);
});

test("an inbox reads each pending watermark and masks muted unread counts", async () => {
  const day = 86_400_000;
  const base = Date.now() - 8 * day;
  const asTime = (offset: number) =>
    toPrismaDateTime(new Date(base + offset * day));
  const scenarios = [
    {
      expected: 4,
      lastReadAt: null,
      lastReadSequence: null,
      mutedAt: null,
      unreadCount: 4,
    },
    {
      expected: 1,
      lastReadAt: asTime(3),
      lastReadSequence: null,
      mutedAt: null,
      unreadCount: null,
    },
    {
      expected: 2,
      lastReadAt: asTime(3),
      lastReadSequence: 1,
      mutedAt: null,
      unreadCount: null,
    },
    {
      expected: 0,
      lastReadAt: asTime(1),
      lastReadSequence: null,
      mutedAt: asTime(1),
      unreadCount: null,
    },
  ];
  const ids = await Promise.all(
    scenarios.map(async ({ expected, ...state }) => {
      const { id } = await tables.MessageConversations.create({});
      await tables.MessageConversationMembers.createAll([
        { conversationId: id, userId: account, ...state },
        { conversationId: id, userId: peer },
      ]);
      await tables.Messages.createAll(
        [1, 2, 4].map((offset, index) => ({
          ciphertext: `message ${index}`,
          conversationId: id,
          createdAt: asTime(offset),
          creationSequence: index + 1,
          iv: "iv",
          ratchetIndex: index,
          senderId: peer,
        }))
      );
      return { expected, id };
    })
  );
  const list = await readInbox();
  expect(list).toHaveLength(ids.length);
  expect(
    ids.map(
      ({ id }) =>
        list.find(({ conversation }) => conversation.id === id)?.unreadCount
    )
  ).toEqual(ids.map(({ expected }) => expected));
  expect(list.every(({ lastMessage }) => lastMessage !== null)).toBe(true);
});

test("Den previews and unread fallback stay inside rejoined membership stints", async () => {
  const day = 86_400_000;
  const base = Date.now() - 8 * day;
  const asTime = (offset: number) =>
    toPrismaDateTime(new Date(base + offset * day));
  const den = await tables.MessageConversations.create({
    _type: "DEN",
    name: "Stints",
    ownerId: peer,
  });
  await tables.MessageConversationMembers.createAll([
    {
      conversationId: den.id,
      createdAt: asTime(1),
      role: "MEMBER",
      unreadCount: null,
      userId: account,
    },
    { conversationId: den.id, role: "OWNER", userId: peer },
  ]);
  await tables.MessageConversationMembershipEvents.createAll(
    (["JOINED", "LEFT", "JOINED"] as const).map((action, index) => ({
      action,
      actorId: account,
      conversationId: den.id,
      createdAt: asTime(index * 2 + 1),
    }))
  );
  await tables.Messages.create({
    ciphertext: "inside",
    conversationId: den.id,
    createdAt: asTime(2),
    iv: "iv",
    senderId: peer,
  });
  await tables.Messages.create({
    ciphertext: "gap",
    conversationId: den.id,
    createdAt: asTime(4),
    iv: "iv",
    ratchetIndex: 1,
    senderId: peer,
  });
  const [gapView] = await readInbox();
  expect(gapView?.lastMessage?.id ?? null).toBeNull();
  expect(gapView?.unreadCount).toBe(1);
  const rejoined = await tables.Messages.create({
    ciphertext: "returned",
    conversationId: den.id,
    createdAt: asTime(6),
    iv: "iv",
    ratchetIndex: 2,
    senderId: peer,
  });
  const [currentView] = await readInbox();
  expect(currentView?.lastMessage?.id).toBe(rejoined.id);
  expect(currentView?.unreadCount).toBe(2);
});

test("a deleted peer remains readable without private credentials until the DM deadline", async () => {
  const response = await postDm(peer);
  const { conversation } = await response.json();
  const conversationId = conversation.id;
  const sessionId = crypto.randomUUID();
  await tables.Sessions.create({
    id: sessionId,
    userId: peer,
    token: crypto.randomUUID(),
    createdAt: toPrismaDateTime(new Date()),
    expiresAt: toPrismaDateTime(new Date(Date.now() + 600_000)),
  });
  await tables.Messages.create({
    conversationId,
    senderId: peer,
    ciphertext: "remove",
    iv: "iv",
  });
  try {
    const deletion = await databaseExports.requestAccountDeletion({
      sessionId,
      userId: peer,
      username: peer,
    });
    expect(deletion.status).toBe("accepted");
    const listed = await read();
    const body = await listed.json();
    expect(body.items).toHaveLength(1);
    expect(body.items[0].conversation.members).toContainEqual(
      expect.objectContaining({
        user: expect.objectContaining({
          displayName: "Deleted account",
          username: "~deleted",
        }),
      })
    );
    expect(
      await tables.MessageIdentities.where({ userId: peer }).first()
    ).toMatchObject({
      publicKey: `public-key:${peer}`,
      encryptedPrivateKey: "",
    });
    const { getConversationForUser, hasLeftConversation } =
      await import("@/lib/messages/server");
    const detail = await getConversationForUser(conversationId, account);
    if (!detail) {
      throw new Error("Missing retained chat");
    }
    expect(hasLeftConversation(detail, account)).toBeTrue();
    expect(
      detail.members.find((member) => member.userId === peer)?.user
    ).toMatchObject({
      displayName: "Deleted account",
      username: "~deleted",
      messageIdentity: { publicKey: `public-key:${peer}` },
    });
    expect(JSON.stringify(detail)).not.toContain("encryptedPrivateKey");
    expect(JSON.stringify(detail)).not.toContain("~deleted-");
    await tables.MessageConversations.where({ id: conversationId }).updateFirst(
      {
        deletedPeerUntil: toPrismaDateTime(new Date(0)),
      }
    );
    expect(await getConversationForUser(conversationId, account)).toBeNull();
    const hidden = await read();
    expect(await hidden.json()).toMatchObject({ items: [] });
  } finally {
    await tables.AccountDeletionRequests.where({
      userId: peer,
    }).deleteAndCount();
  }
});
