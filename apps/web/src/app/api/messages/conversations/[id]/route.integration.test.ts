import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, toPrismaDateTime } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Conversation detail tests");
const tables = prisma.orm.public;
let viewer: string | null;
let owner: string;
let peer: string;
let outsider: string;
let conversationId: string;
const day = (number: number) =>
  toPrismaDateTime(new Date(Date.UTC(2026, 0, number)));

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { GET } = await import("./route");

beforeEach(async () => {
  [owner, peer, outsider] = await Promise.all([
    users.create(),
    users.create(),
    users.create(),
  ]);
  viewer = owner;
  ({ id: conversationId } = await tables.MessageConversations.create({
    _type: "DEN",
    ownerId: owner,
  }));
  await tables.MessageConversationMembers.createAll([
    { conversationId, createdAt: day(1), role: "OWNER", userId: owner },
    { conversationId, createdAt: day(2), role: "MEMBER", userId: peer },
  ]);
});
afterEach(async () => {
  await tables.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await users.clean();
});
afterAll(closePrisma);

const get = () =>
  GET(new Request("http://localhost/api/messages/conversation"), {
    params: Promise.resolve({ id: conversationId }),
  });

test("requires an authenticated member", async () => {
  viewer = null;
  const guest = await get();
  viewer = outsider;
  const nonmember = await get();
  expect([guest.status, nonmember.status]).toEqual([401, 404]);
});

test("derives roster windows from stored stints, capping them at the reader's departure", async () => {
  await tables.MessageConversationMembershipEvents.createAll([
    { action: "JOINED", actorId: peer, conversationId, createdAt: day(2) },
    { action: "LEFT", actorId: peer, conversationId, createdAt: day(3) },
    { action: "JOINED", actorId: peer, conversationId, createdAt: day(5) },
  ]);
  const active = await get();
  expect(active.status).toBe(200);
  expect(await active.json()).toMatchObject({
    conversation: {
      members: expect.arrayContaining([
        expect.objectContaining({
          membershipWindows: [
            { after: "2026-01-01T00:00:00.000Z", before: null },
          ],
          userId: owner,
        }),
        expect.objectContaining({
          membershipWindows: [
            {
              after: "2026-01-02T00:00:00.000Z",
              before: "2026-01-03T00:00:00.000Z",
            },
            { after: "2026-01-05T00:00:00.000Z", before: null },
          ],
          userId: peer,
        }),
      ]),
    },
  });
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: owner,
  }).updateFirst({ leftAt: day(4) });
  const departed = await get();
  expect(departed.status).toBe(200);
  expect(await departed.json()).toMatchObject({
    conversation: {
      members: expect.arrayContaining([
        expect.objectContaining({
          membershipWindows: [
            {
              after: "2026-01-02T00:00:00.000Z",
              before: "2026-01-03T00:00:00.000Z",
            },
          ],
          userId: peer,
        }),
      ]),
    },
  });
});

test("a DM omits windows and returns stored wraps, sent count, and the caller's preferences", async () => {
  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    _type: "DM",
  });
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: owner,
  }).updateFirst({ themeKey: "ocean" });
  await tables.MessageConversationKeys.create({
    conversationId,
    encryptedKey: "fixture-wrap",
    iv: "fixture",
    ownerUserId: owner,
    version: 1,
  });
  await tables.Messages.createAll(
    [owner, peer].map((senderId, index) => ({
      ciphertext: "fixture",
      conversationId,
      iv: "fixture",
      ratchetIndex: index + 1,
      senderId,
    }))
  );
  const response = await get();
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({
    keys: [
      {
        encryptedKey: { ciphertext: "fixture-wrap", iv: "fixture" },
        ownerUserId: owner,
        version: 1,
      },
    ],
    mySentCount: 1,
    prefs: { themeKey: "ocean" },
  });
  expect(body.conversation.members).toHaveLength(2);
  expect(body.conversation.members).not.toContainEqual(
    expect.objectContaining({ membershipWindows: expect.anything() })
  );
});

test("a reopened thread restores peer delivery and read positions only for active readers", async () => {
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: peer,
  }).updateFirst({ lastDeliveredAt: day(4), lastReadAt: day(3) });
  const peerMarks = async () => {
    const response = await get();
    expect(response.status).toBe(200);
    const body = await response.json();
    return body.conversation.members.find(
      (row: { userId: string }) => row.userId === peer
    );
  };
  expect(await peerMarks()).toMatchObject({
    lastDeliveredAt: "2026-01-04T00:00:00.000Z",
    lastReadAt: "2026-01-03T00:00:00.000Z",
  });
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: owner,
  }).updateFirst({ leftAt: day(2) });
  expect(await peerMarks()).toMatchObject({
    lastDeliveredAt: null,
    lastReadAt: null,
  });
});
