import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";

import { closePrisma, prisma, toPrismaDateTime } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

import {
  getConversationForUser,
  hasLeftConversation,
  isBlockedFromConversation,
  isConversationMember,
  nextRatchetIndex,
} from "./server";

const users = disposableUsers("Message server tests");
const tables = prisma.orm.public;
let owner: string;
let peer: string;
let stranger: string;
let conversationId: string;

beforeEach(async () => {
  [owner, peer, stranger] = await Promise.all([
    users.create(),
    users.create(),
    users.create(),
  ]);
  ({ id: conversationId } = await tables.MessageConversations.create({
    pairKey: [owner, peer].toSorted().join(":"),
  }));
  await tables.MessageConversationMembers.createAll([
    { conversationId, userId: owner },
    { conversationId, userId: peer },
  ]);
});

afterEach(async () => {
  await tables.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await users.clean();
});
afterAll(closePrisma);

test("uses the newest wrap counter, bounded below by the stored sender history", async () => {
  expect(await nextRatchetIndex(conversationId, owner)).toBe(0);
  await tables.Messages.createAll(
    [0, 1].map((ratchetIndex) => ({
      ciphertext: "sealed",
      conversationId,
      iv: "message-iv",
      ratchetIndex,
      senderId: owner,
    }))
  );
  expect(await nextRatchetIndex(conversationId, owner)).toBe(2);
  await tables.MessageConversationKeys.createAll([
    {
      conversationId,
      encryptedKey: "old",
      iv: "wrap-iv",
      ownerUserId: owner,
      ratchetCounter: 50,
      version: 1,
    },
    {
      conversationId,
      encryptedKey: "current",
      iv: "wrap-iv",
      ownerUserId: owner,
      ratchetCounter: 0,
      version: 2,
    },
  ]);
  expect(await nextRatchetIndex(conversationId, owner)).toBe(2);
  const wrap = await tables.MessageConversationKeys.where({
    conversationId,
    ownerUserId: owner,
    version: 2,
  }).first();
  if (!wrap) {
    throw new Error("Missing latest wrap");
  }
  await tables.MessageConversationKeys.where({ id: wrap.id }).updateFirst({
    ratchetCounter: 12,
  });
  expect(await nextRatchetIndex(conversationId, owner)).toBe(12);
  expect(await nextRatchetIndex(conversationId, peer)).toBe(0);
});

test("a stored block hides a DM for both members unless the caller opts out", async () => {
  expect(await getConversationForUser(conversationId, stranger)).toBeNull();
  const dm = await getConversationForUser(conversationId, owner);
  expect(dm?.type).toBe("DM");
  expect(dm).not.toHaveProperty("_type");
  await tables.Blocks.create({ blockedId: owner, blockerId: peer });
  expect(await getConversationForUser(conversationId, owner)).toBeNull();
  expect(await getConversationForUser(conversationId, peer)).toBeNull();
  const send = await getConversationForUser(conversationId, owner, {
    enforceBlocks: false,
  });
  expect(send?.id).toBe(conversationId);
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: peer,
  }).deleteAndCount();
  expect(
    await isBlockedFromConversation(
      { members: [{ userId: owner }], type: "DM" },
      owner
    )
  ).toBe(false);
  expect(await getConversationForUser(conversationId, owner)).not.toBeNull();
});

test("den details carry persisted roster state across blocks and departures", async () => {
  await tables.Blocks.create({ blockedId: owner, blockerId: peer });
  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    _type: "DEN",
    inviteCode: crypto.randomUUID(),
    membershipSeq: 3,
    name: "Game night",
    ownerId: owner,
    pairKey: null,
  });
  await Promise.all([
    tables.MessageConversationMembers.where({
      conversationId,
      userId: owner,
    }).updateFirst({ role: "OWNER" }),
    tables.MessageConversationMembers.where({
      conversationId,
      userId: peer,
    }).updateFirst({ role: "ADMIN" }),
    tables.MessageConversationMembers.create({
      conversationId,
      userId: stranger,
    }),
  ]);
  const den = await getConversationForUser(conversationId, owner);
  expect(den).toMatchObject({
    membershipSeq: 3,
    name: "Game night",
    pairKey: null,
    type: "DEN",
  });
  expect(den?.inviteCode).toBeString();
  expect(den?.members.map(({ role }) => role).toSorted()).toEqual([
    "ADMIN",
    "MEMBER",
    "OWNER",
  ]);
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: owner,
  }).updateFirst({ leftAt: toPrismaDateTime(new Date()) });
  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    membershipSeq: 11,
  });
  const departed = await getConversationForUser(conversationId, owner);
  expect(departed?.membershipSeq).toBe(11);
  expect(hasLeftConversation(departed ?? {}, owner)).toBe(true);
  expect(await isConversationMember(conversationId, owner)).toBe(false);
});
