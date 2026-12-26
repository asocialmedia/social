import { afterAll, beforeAll, expect, test } from "bun:test";

import { toPrismaDateTime } from "../dates";
import prisma from "../prisma";
import { visibleToUser } from "./access/visibility";
import {
  chatLifecycleSnapshot,
  changeChatRetention,
  endIncognito,
  guardNormalChatSend,
  privateDeliveryConsent,
  startIncognito,
} from "./lifecycle";
import { commitMessageSearchMutation } from "./search/search-index";

const alice = crypto.randomUUID();
const bob = crypto.randomUUID();
const outsider = crypto.randomUUID();
const dm = crypto.randomUUID();
const den = crypto.randomUUID();
const legacy = crypto.randomUUID();
const members = [alice, bob];
const tables = prisma.orm.public;
beforeAll(async () => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error("Use disposable services");
  }
  await tables.Users.createAll(
    [...members, outsider].map((id) => ({ id, username: id, displayName: id }))
  );
  await tables.MessageConversations.createAll([
    { id: dm },
    { id: den, _type: "DEN", ownerId: alice },
  ]);
  await tables.MessageConversationMembers.createAll(
    [dm, den].flatMap((conversationId) =>
      members.map((userId) => ({ conversationId, userId }))
    )
  );
  await tables.Messages.create({
    id: legacy,
    senderId: alice,
    conversationId: dm,
    iv: "legacy-iv",
    ciphertext: "legacy-body",
  });
});
afterAll(async () => {
  await tables.MessageConversations.where((c) =>
    c.id.in([dm, den])
  ).deleteAndCount();
  await tables.Users.where((u) =>
    u.id.in([...members, outsider])
  ).deleteAndCount();
});
function respond(
  userId: string,
  action: "approve" | "withdraw" | "status" = "approve"
) {
  return privateDeliveryConsent({
    conversationId: dm,
    userId,
    action,
    version: 1,
    membershipSeq: 0,
  });
}
test("DM cutover requires live consent and preserves old history while blocking legacy writes", async () => {
  await expect(respond(outsider)).rejects.toMatchObject({ status: 404 });
  await startIncognito(dm, alice);
  await expect(respond(alice)).rejects.toMatchObject({
    code: "INCOGNITO_ACTIVE",
  });
  const { activeSession } = await chatLifecycleSnapshot(dm, bob);
  if (!activeSession) {
    throw new Error("missing active session");
  }
  await endIncognito(dm, alice, activeSession.id);
  const { retentionVersion } = await chatLifecycleSnapshot(dm, bob);
  await changeChatRetention(dm, alice, 86_400, retentionVersion);
  await expect(respond(bob)).rejects.toMatchObject({
    code: "RETENTION_ACTIVE",
  });
  await changeChatRetention(dm, alice, 0, retentionVersion + 1);
  expect(await respond(alice)).toEqual({
    approved: 1,
    mine: true,
    required: 2,
    version: 0,
  });
  expect(await respond(alice, "withdraw")).toHaveProperty("approved", 0);
  await respond(alice);
  await tables.MessageConversationMembers.where({
    conversationId: dm,
    userId: alice,
  }).updateFirst({ privateDeliveryVoteUntil: toPrismaDateTime(new Date(0)) });
  expect(await respond(bob)).toHaveProperty("version", 0);
  await prisma.transaction((tx) =>
    guardNormalChatSend(dm, bob, retentionVersion + 2, tx)
  );
  expect(await respond(alice)).toHaveProperty("version", 1);
  expect(await respond(bob, "withdraw")).toHaveProperty("version", 1);
  const snapshot = await chatLifecycleSnapshot(dm, alice);
  expect(snapshot.privateDeliveryVersion).toBe(1);
  await expect(
    prisma.transaction((tx) =>
      guardNormalChatSend(dm, alice, snapshot.retentionVersion, tx)
    )
  ).rejects.toMatchObject({ code: "PRIVATE_DELIVERY_REQUIRED" });
  await expect(startIncognito(dm, alice)).rejects.toMatchObject({
    code: "PRIVATE_DELIVERY_REQUIRED",
  });
  expect(
    await commitMessageSearchMutation({
      kind: "upsert",
      conversationId: dm,
      messageId: legacy,
      senderId: alice,
      expectedRevision: 1,
      ciphertext: "changed",
      iv: "new",
      editWindowStart: new Date(0),
      editedAt: new Date(),
    })
  ).toEqual({ status: "private-delivery" });
  const message = await tables.Messages.where({ id: legacy })
    .where(visibleToUser(bob))
    .first();
  expect(message?.ciphertext).toBe("legacy-body");
  expect(message?.iv).toBe("legacy-iv");
  const rows = await tables.MessageConversationMembers.where({
    conversationId: dm,
  }).all();
  expect(
    rows.every(
      (row) =>
        row.privateDeliveryVote === null &&
        row.privateDeliveryVoteUntil === null
    )
  ).toBe(true);
});
test("Den consent is bound to the exact MLS group and roster generation even with concurrent votes", async () => {
  const vote = (userId: string, membershipSeq: number, group: string) =>
    privateDeliveryConsent({
      conversationId: den,
      userId,
      action: "approve",
      membershipSeq,
      version: 2,
      groupRoom: `mls_${group.repeat(43)}`,
    });
  await vote(alice, 0, "a");
  expect(await vote(bob, 0, "b")).toHaveProperty("approved", 1);
  await tables.MessageConversations.where({ id: den }).updateFirst({
    membershipSeq: 1,
  });
  await expect(vote(bob, 0, "a")).rejects.toMatchObject({
    code: "CHAT_STATE_CHANGED",
  });
  expect(await vote(bob, 1, "a")).toHaveProperty("approved", 1);
  await tables.MessageConversationMembers.where({
    conversationId: den,
    userId: alice,
  }).updateFirst({ leftAt: toPrismaDateTime(new Date()) });
  await expect(vote(alice, 1, "a")).rejects.toMatchObject({ status: 404 });
  await tables.MessageConversationMembers.where({
    conversationId: den,
    userId: alice,
  }).updateFirst({ leftAt: null });
  await tables.MessageConversations.where({ id: den }).updateFirst({
    membershipSeq: 2,
  });
  const results = await Promise.all(members.map((id) => vote(id, 2, "c")));
  expect(results.map((row) => row.version).toSorted()).toEqual([0, 2]);
  expect(await chatLifecycleSnapshot(den, bob)).toHaveProperty(
    "privateDeliveryVersion",
    2
  );
});
