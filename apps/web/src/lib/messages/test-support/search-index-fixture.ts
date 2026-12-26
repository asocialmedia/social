import { prisma, toPrismaDateTime } from "@asm/db";
import { messageSearchGramKeys } from "@asm/messages/search";

import { seedVerifiedMessageEpochFixture } from "./epoch-readability-fixture";

const tables = prisma.orm.public;

export async function seedSearchIndex(
  conversationId: string,
  viewer: string,
  sender: string,
  count: number
) {
  await tables.MessageConversationMembers.create({
    conversationId,
    userId: sender,
  });
  await tables.MessageConversationKeys.create({
    conversationId,
    encryptedKey: "search-wrap",
    iv: "wrap-iv",
    ownerUserId: viewer,
  });
  await seedVerifiedMessageEpochFixture(conversationId);
  const term = await tables.MessageSearchTerms.create({
    conversationId,
    documentFrequency: count,
    gramKeys: messageSearchGramKeys("needle"),
    normalized: "needle",
  });
  const now = Date.now();
  const messages = Array.from({ length: count }, (_, index) => ({
    ciphertext: "sealed",
    conversationId,
    createdAt: toPrismaDateTime(new Date(now - index * 1000)),
    creationSequence: count - index,
    id: crypto.randomUUID(),
    iv: "message-iv",
    keyEpoch: 1,
    ratchetIndex: count - index,
    revision: 1,
    senderId: sender,
  }));
  await tables.Messages.createAll(messages);
  await tables.MessageSearchDocuments.createAll(
    messages.map(({ id, createdAt }) => ({
      conversationId,
      createdAt,
      messageId: id,
      revision: 1,
      termIds: [term.id],
    }))
  );
  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    changeSeq: count,
  });
  await tables.MessageSearchCoverage.create({
    backfillCompletedAt: toPrismaDateTime(new Date()),
    completedChangeSeq: count,
    conversationId,
    rowsTraversed: count,
  });
  return messages;
}

export async function clearSearchIndex(conversationId: string) {
  await Promise.all([
    tables.MessageSearchReferences.where({ conversationId }).deleteAndCount(),
    tables.MessageSearchDocuments.where({ conversationId }).deleteAndCount(),
    tables.MessageSearchTerms.where({ conversationId }).deleteAndCount(),
    tables.MessageSearchCoverage.where({ conversationId }).deleteAndCount(),
    tables.MessageSearchCountRequests.where({
      conversationId,
    }).deleteAndCount(),
  ]);
}
