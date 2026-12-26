import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";

import * as databaseExports from "@asm/db";
import {
  closeMessageSearchPool,
  commitMessageIdentityBackupRefresh,
  fromPrismaDateTime,
  countMessageSearchCandidates,
  hydrateSearchMessageCandidates,
  keys,
  listRunnableMessageSearchOutbox,
  listMessageSearchReferences,
  persistSearchDocument,
  prisma,
  rawExecute,
  recordMessageSearchOutboxFailure,
  readMessageSearchViewerEpochCoverage,
  searchMessageCandidates,
  toPrismaDateTime,
} from "@asm/db";
import {
  KDF_ITERATIONS,
  deriveMasterKey,
  encryptMessage,
  encryptWithMasterKey,
  exportPrivateKeyJwk,
  exportPublicKeyJwk,
  generateAccountSecret,
  generateIdentityKeyPair,
  generateRootKey,
  hashAccountSecret,
  publicKeyJwkToBase64,
  wrapRootKey,
  wrapRootKeyForMembers,
} from "@asm/messages/crypto";
import { messageSearchGramKeys } from "@asm/messages/normalization";

import {
  clearMessageSearchKeyCache,
  processMessageSearchBackfill,
  processMessageSearchOutbox,
} from "./message-search-index";
import type { MessageSearchWorkerMetricEvent } from "./message-search-metrics";
import hideSearchTerms from "./test-sql/hide-search-terms.sql" with { type: "text" };
import restoreSearchTerms from "./test-sql/restore-search-terms.sql" with { type: "text" };

const runId = crypto.randomUUID();
const conversationId = crypto.randomUUID();
const messageId = crypto.randomUUID();
const outboxId = crypto.randomUUID();
const ownerId = `epoch-owner-${runId}`;
const peerId = `epoch-peer-${runId}`;
const content = "Résumé 東京 https://example.test/needle";
const fragments = [{ grams: messageSearchGramKeys("needle"), text: "needle" }];
const membershipWindows = [{ after: null, before: null }];
const logger = { warn: () => {} };

async function makeIdentity(userId: string) {
  const pair = await generateIdentityKeyPair();
  const masterKeyHash = await hashAccountSecret(generateAccountSecret());
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const backup = await encryptWithMasterKey(
    await deriveMasterKey(masterKeyHash, salt, KDF_ITERATIONS),
    JSON.stringify(await exportPrivateKeyJwk(pair.privateKey))
  );
  return {
    identity: {
      encryptedPrivateKey: `${backup.iv}.${backup.ciphertext}`,
      kdfIterations: KDF_ITERATIONS,
      masterKeyHash,
      publicKey: publicKeyJwkToBase64(await exportPublicKeyJwk(pair.publicKey)),
      salt: Buffer.from(salt).toString("base64"),
      userId,
    },
    pair,
  };
}

let rootKey: Uint8Array;
let owner: Awaited<ReturnType<typeof makeIdentity>>;
let peer: Awaited<ReturnType<typeof makeIdentity>>;
let originalOwnerWrap: { id: string; encryptedKey: string; iv: string };

async function searchInput(userId: string) {
  const conversation = await prisma.orm.public.MessageConversations.where({
    id: conversationId,
  }).first();
  return {
    conversationId,
    fragments,
    limit: 20,
    membershipWindows,
    snapshotSequence: conversation?.changeSeq ?? 0,
    userId,
  };
}

async function searchIds(userId: string) {
  const candidates = await searchMessageCandidates(await searchInput(userId));
  return candidates.map((row) => row.id);
}

async function settleBackfill(): Promise<void> {
  // oxlint-disable no-await-in-loop -- This tiny fixture deliberately traverses the resumable worker protocol.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const result = await processMessageSearchBackfill(conversationId, logger);
    if (result.finished) {
      return;
    }
  }
  // oxlint-enable no-await-in-loop
  throw new Error("Fixture backfill did not settle");
}

beforeAll(async () => {
  const database = new URL(keys.DATABASE_URL);
  if (
    process.env.NODE_ENV === "production" ||
    !["localhost", "127.0.0.1", "::1"].includes(database.hostname) ||
    database.pathname !== "/asocialmedia"
  ) {
    throw new Error(
      "Epoch integration fixtures require the local test database"
    );
  }
  [owner, peer] = await Promise.all([
    makeIdentity(ownerId),
    makeIdentity(peerId),
  ]);
  rootKey = generateRootKey();
  const fanout = await wrapRootKeyForMembers(
    owner.pair.privateKey,
    [owner, peer].map((member) => ({
      publicKeyBase64: member.identity.publicKey,
      userId: member.identity.userId,
    })),
    conversationId,
    rootKey
  );
  expect(fanout.skipped).toEqual([]);
  const encrypted = await encryptMessage(rootKey, peerId, 1, conversationId, {
    content,
    type: "text",
  });
  await prisma.transaction(async (tx) => {
    await tx.orm.public.Users.createAll(
      [ownerId, peerId].map((id) => ({
        displayName: id,
        email: `${id}@example.test`,
        id,
        username: id,
      }))
    );
    await tx.orm.public.MessageIdentities.createAll([
      owner.identity,
      peer.identity,
    ]);
    await tx.orm.public.MessageConversations.create({
      changeSeq: 1,
      id: conversationId,
      pairKey: [ownerId, peerId].toSorted().join(":"),
    });
    await tx.orm.public.MessageConversationMembers.createAll(
      [ownerId, peerId].map((userId) => ({ conversationId, userId }))
    );
    await tx.orm.public.MessageConversationKeys.createAll(
      fanout.wrapped.map((wrap) => ({
        conversationId,
        encryptedKey: wrap.encryptedKey.ciphertext,
        iv: wrap.encryptedKey.iv,
        ownerUserId: wrap.userId,
        version: 1,
        wrapperPublicKey: owner.identity.publicKey,
        wrapperUserId: ownerId,
      }))
    );
    await tx.orm.public.Messages.create({
      conversationId,
      creationSequence: 1,
      id: messageId,
      keyEpoch: 1,
      senderId: peerId,
      ...encrypted,
    });
    await tx.orm.public.MessageSearchOutbox.create({
      changeSequence: 1,
      conversationId,
      id: outboxId,
      kind: "upsert",
      messageId,
      revision: 1,
    });
  });
  const wrap = await prisma.orm.public.MessageConversationKeys.where({
    conversationId,
    ownerUserId: ownerId,
    version: 1,
  }).first();
  if (!wrap) {
    throw new Error("Owner fixture wrap missing");
  }
  originalOwnerWrap = wrap;
});

afterAll(async () => {
  clearMessageSearchKeyCache();
  await prisma.orm.public.MessageSearchReferences.where({
    conversationId,
  }).deleteAndCount();
  await prisma.orm.public.MessageSearchDocuments.where({
    conversationId,
  }).deleteAndCount();
  await prisma.orm.public.MessageSearchTerms.where({
    conversationId,
  }).deleteAndCount();
  await prisma.orm.public.MessageSearchOutbox.where({
    conversationId,
  }).deleteAndCount();
  await prisma.orm.public.MessageSearchCoverage.where({
    conversationId,
  }).deleteAndCount();
  await prisma.orm.public.MessageConversationChanges.where({
    conversationId,
  }).deleteAndCount();
  await prisma.orm.public.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await prisma.orm.public.MessageSearchAccountState.where((account) =>
    account.userId.in([ownerId, peerId])
  ).deleteAndCount();
  await prisma.orm.public.Users.where((user) =>
    user.id.in([ownerId, peerId])
  ).deleteAndCount();
  await closeMessageSearchPool();
});

async function withSearchConversation(
  run: (fixtureId: string) => Promise<void>
): Promise<void> {
  const fixtureId = crypto.randomUUID();
  await prisma.orm.public.MessageConversations.create({
    changeSeq: 4,
    id: fixtureId,
  });
  try {
    await prisma.orm.public.MessageConversationMembers.createAll(
      [ownerId, peerId].map((userId) => ({ conversationId: fixtureId, userId }))
    );
    await run(fixtureId);
  } finally {
    const where = { conversationId: fixtureId };
    await Promise.all([
      prisma.orm.public.MessageSearchCoverage.where(where).deleteAndCount(),
      prisma.orm.public.MessageSearchDocuments.where(where).deleteAndCount(),
      prisma.orm.public.MessageSearchTerms.where(where).deleteAndCount(),
      prisma.orm.public.MessageSearchReferences.where(where).deleteAndCount(),
      prisma.orm.public.MessageSearchOutbox.where(where).deleteAndCount(),
      prisma.orm.public.MessageSearchGap.where(where).deleteAndCount(),
    ]);
    await prisma.orm.public.MessageConversations.where({
      id: fixtureId,
    }).deleteAndCount();
  }
}

test("stale and deleted outbox revisions settle without exposing ciphertext to the index", async () => {
  await withSearchConversation(async (fixtureId) => {
    const timestamp = toPrismaDateTime(new Date());
    const [edited, deleted] = await prisma.orm.public.Messages.createAll([
      {
        ciphertext: "stale text",
        conversationId: fixtureId,
        creationSequence: 1,
        iv: "invalid",
        keyEpoch: 1,
        ratchetIndex: 1,
        revision: 2,
        senderId: peerId,
      },
      {
        ciphertext: "deleted text",
        conversationId: fixtureId,
        creationSequence: 2,
        deletedAt: timestamp,
        iv: "invalid",
        keyEpoch: 1,
        ratchetIndex: 2,
        senderId: peerId,
      },
    ]);
    const events = await prisma.orm.public.MessageSearchOutbox.createAll([
      {
        changeSequence: 1,
        conversationId: fixtureId,
        kind: "upsert",
        messageId: edited.id,
        revision: 1,
      },
      {
        changeSequence: 3,
        conversationId: fixtureId,
        kind: "delete",
        messageId: deleted.id,
        revision: 1,
      },
    ]);
    const warnings: unknown[] = [];
    await Promise.all(
      events.map(({ id }) =>
        processMessageSearchOutbox(id, {
          warn: (...args) => warnings.push(args),
        })
      )
    );
    const settled = await prisma.orm.public.MessageSearchOutbox.where({
      conversationId: fixtureId,
    }).all();
    expect(settled).toHaveLength(2);
    expect(settled.every(({ completedAt }) => completedAt !== null)).toBe(true);
    expect(
      await prisma.orm.public.MessageSearchTerms.where({
        conversationId: fixtureId,
      }).all()
    ).toEqual([]);
    expect(
      await prisma.orm.public.MessageSearchReferences.where({
        conversationId: fixtureId,
      }).all()
    ).toEqual([]);
    expect(warnings).toEqual([]);
  });
});

async function wrapFixtureEpoch(fixtureId: string): Promise<void> {
  const fanout = await wrapRootKeyForMembers(
    owner.pair.privateKey,
    [{ publicKeyBase64: owner.identity.publicKey, userId: ownerId }],
    fixtureId,
    rootKey
  );
  const [wrap] = fanout.wrapped;
  if (!wrap) {
    throw new Error("Missing authenticated wrap");
  }
  await prisma.orm.public.MessageConversationKeys.create({
    conversationId: fixtureId,
    encryptedKey: wrap.encryptedKey.ciphertext,
    iv: wrap.encryptedKey.iv,
    ownerUserId: ownerId,
    version: 1,
    wrapperPublicKey: owner.identity.publicKey,
    wrapperUserId: ownerId,
  });
}

test("backfill distinguishes corrupt ciphertext from unavailable and unknown epochs", async () => {
  await withSearchConversation(async (fixtureId) => {
    await wrapFixtureEpoch(fixtureId);
    const rows = await prisma.orm.public.Messages.createAll(
      [1, 2, 2, null].map((keyEpoch, index) => ({
        ciphertext: "invalid payload",
        conversationId: fixtureId,
        creationSequence: index + 1,
        iv: "invalid",
        keyEpoch,
        ratchetIndex: index + 1,
        senderId: peerId,
      }))
    );
    const metrics: MessageSearchWorkerMetricEvent[] = [];
    const warnings: { fields: Record<string, unknown>; message: string }[] = [];
    const log = {
      warn: (fields: Record<string, unknown>, message: string) =>
        warnings.push({ fields, message }),
    };
    const first = await processMessageSearchBackfill(fixtureId, log, {
      record: (event) => metrics.push(event),
    });
    expect(first.finished).toBe(false);
    expect(first.nextCursorMessageId).toBeString();
    expect(metrics).toMatchObject([
      { outcome: "unreadable", rows: 4, unreadableRows: 4 },
    ]);
    const gaps = await prisma.orm.public.MessageSearchGap.where({
      conversationId: fixtureId,
    })
      .orderBy((gap) => gap.messageId.asc())
      .all();
    expect(gaps).toMatchObject(
      rows
        .map(({ id, keyEpoch }) => ({
          keyEpoch,
          messageId: id,
          unrecoverableEpoch: keyEpoch === 2,
        }))
        .toSorted((left, right) =>
          left.messageId.localeCompare(right.messageId)
        )
    );
    const coverage = await prisma.orm.public.MessageSearchCoverage.where({
      conversationId: fixtureId,
    }).first();
    expect(coverage).toMatchObject({
      backfillCursorMessageId: first.nextCursorMessageId,
      hasUnreadableMessages: true,
      rowsTraversed: 4,
      unrecoverableEpochs: 1,
    });
    expect(warnings).toHaveLength(4);
    expect(
      warnings.every(
        ({ fields, message }) =>
          Object.keys(fields).toSorted().join(",") ===
            "conversationId,messageId" &&
          message ===
            "DM search history contains a message without a readable key epoch"
      )
    ).toBe(true);

    await expect(
      processMessageSearchBackfill(fixtureId, logger)
    ).resolves.toEqual({ finished: true, nextCursorMessageId: null });
    await expect(
      processMessageSearchBackfill(fixtureId, logger)
    ).resolves.toEqual({ finished: true, nextCursorMessageId: null });
    await expect(
      processMessageSearchBackfill(crypto.randomUUID(), logger)
    ).resolves.toEqual({ finished: true, nextCursorMessageId: null });
  });
});

test("live indexing only reports the outbox id for an unreadable epoch", async () => {
  await withSearchConversation(async (fixtureId) => {
    const message = await prisma.orm.public.Messages.create({
      ciphertext: "fixture ciphertext",
      conversationId: fixtureId,
      creationSequence: 1,
      iv: "fixture IV",
      keyEpoch: 3,
      senderId: peerId,
    });
    const event = await prisma.orm.public.MessageSearchOutbox.create({
      changeSequence: 1,
      conversationId: fixtureId,
      kind: "upsert",
      messageId: message.id,
      revision: 1,
    });
    const warnings: unknown[] = [];
    await processMessageSearchOutbox(event.id, {
      warn: (...args) => warnings.push(args),
    });
    expect(warnings).toEqual([
      [
        { outboxId: event.id },
        "DM search item is waiting for a readable message-key epoch",
      ],
    ]);
    expect(
      await prisma.orm.public.MessageSearchGap.where({
        conversationId: fixtureId,
        messageId: message.id,
      }).first()
    ).toMatchObject({ keyEpoch: 3, unrecoverableEpoch: true });
    expect(
      await prisma.orm.public.MessageSearchDocuments.where({
        messageId: message.id,
      }).first()
    ).toBeNull();
  });
});

test("a failed worker commit leaves the outbox retryable until PostgreSQL can persist the index", async () => {
  await withSearchConversation(async (fixtureId) => {
    await wrapFixtureEpoch(fixtureId);
    const encrypted = await encryptMessage(rootKey, peerId, 1, fixtureId, {
      content,
      type: "text",
    });
    const message = await prisma.orm.public.Messages.create({
      conversationId: fixtureId,
      creationSequence: 1,
      keyEpoch: 1,
      senderId: peerId,
      ...encrypted,
    });
    const event = await prisma.orm.public.MessageSearchOutbox.create({
      changeSequence: 1,
      conversationId: fixtureId,
      kind: "upsert",
      messageId: message.id,
      revision: 1,
    });
    const metrics: MessageSearchWorkerMetricEvent[] = [];
    const warnings: unknown[] = [];
    const capture = {
      record: (metric: MessageSearchWorkerMetricEvent) => metrics.push(metric),
    };
    const log = { warn: (...args: unknown[]) => warnings.push(args) };
    await rawExecute(hideSearchTerms);
    try {
      await expect(
        processMessageSearchOutbox(event.id, log, capture)
      ).rejects.toThrow();
      expect(
        await prisma.orm.public.MessageSearchOutbox.where({
          id: event.id,
        }).first()
      ).toMatchObject({ completedAt: null });
      expect(
        await prisma.orm.public.MessageSearchDocuments.where({
          messageId: message.id,
        }).first()
      ).toBeNull();
    } finally {
      await rawExecute(restoreSearchTerms);
    }
    await processMessageSearchOutbox(event.id, log, capture);
    const settled = await prisma.orm.public.MessageSearchOutbox.where({
      id: event.id,
    }).first();
    expect(settled?.completedAt).not.toBeNull();
    expect(
      await prisma.orm.public.MessageSearchReferences.where({
        messageId: message.id,
      }).all()
    ).toMatchObject([{ kind: "link", messageId: message.id, ordinal: 0 }]);
    expect(metrics).toMatchObject([
      { job: "live-index", outcome: "retry", rows: 1 },
      { job: "live-index", outcome: "indexed", rows: 1 },
    ]);
    expect(
      metrics.every(
        (metric) => !("conversationId" in metric) && !("messageId" in metric)
      )
    ).toBe(true);
    expect(warnings).toEqual([]);
    const backfill = await processMessageSearchBackfill(
      fixtureId,
      log,
      capture
    );
    expect(backfill).toEqual({
      finished: false,
      nextCursorMessageId: message.id,
    });
    expect(metrics.at(-1)).toMatchObject({
      job: "backfill",
      outcome: "completed",
      rows: 1,
      unreadableRows: 0,
    });
  });
});

test("concurrent backfills let only the committed cursor publish a successor", async () => {
  await withSearchConversation(async (fixtureId) => {
    const message = await prisma.orm.public.Messages.create({
      ciphertext: "undecryptable",
      conversationId: fixtureId,
      creationSequence: 1,
      iv: "invalid",
      keyEpoch: 1,
      senderId: peerId,
    });
    const commit = databaseExports.commitMessageSearchBackfillBatch;
    const ready = Promise.withResolvers<boolean>();
    let arrivals = 0;
    const gate = spyOn(
      databaseExports,
      "commitMessageSearchBackfillBatch"
    ).mockImplementation(async (args) => {
      if (args.conversationId === fixtureId) {
        arrivals += 1;
        if (arrivals === 2) {
          ready.resolve(true);
        }
        const paired = await Promise.race([
          ready.promise,
          Bun.sleep(3000).then(() => false),
        ]);
        if (!paired) {
          throw new Error(
            "Both workers must read the same stored cursor before committing"
          );
        }
      }
      return commit(args);
    });
    try {
      const results = await Promise.all([
        processMessageSearchBackfill(fixtureId, logger),
        processMessageSearchBackfill(fixtureId, logger),
      ]);
      expect(results).toContainEqual({
        finished: false,
        nextCursorMessageId: message.id,
      });
      expect(results).toContainEqual({
        finished: false,
        nextCursorMessageId: null,
      });
      expect(
        await prisma.orm.public.MessageSearchCoverage.where({
          conversationId: fixtureId,
        }).first()
      ).toMatchObject({
        backfillCursorMessageId: message.id,
        rowsTraversed: 1,
      });
    } finally {
      gate.mockRestore();
    }
  });
});

describe("authenticated viewer epoch indexing", () => {
  test("recovers stored identities, authenticates ciphertext and admits only verified viewers", async () => {
    expect(await searchIds(ownerId)).toEqual([]);
    const outcomes: string[] = [];
    await processMessageSearchOutbox(outboxId, logger, {
      record: (metric) => {
        outcomes.push(metric.outcome);
        throw new Error("Unavailable metrics recorder");
      },
    });
    expect(outcomes).toEqual(["indexed"]);
    expect(await searchIds(ownerId)).toEqual([messageId]);
    expect(await searchIds(peerId)).toEqual([messageId]);
    expect(await countMessageSearchCandidates(await searchInput(ownerId))).toBe(
      1
    );
    const proofs = await prisma.orm.public.MessageSearchEpochReadability.where({
      conversationId,
    }).all();
    expect(proofs).toHaveLength(2);
    expect(proofs.every((proof) => proof.readable)).toBe(true);
    expect(JSON.stringify(proofs)).not.toContain(content);
    const stored = await prisma.orm.public.MessageSearchTerms.where({
      conversationId,
    }).all();
    expect(stored.map(({ normalized }) => normalized)).toContain(
      "https://example.test/needle"
    );
    expect(JSON.stringify(stored)).not.toContain(content);
    await processMessageSearchOutbox(outboxId, logger);
    expect(await searchIds(ownerId)).toEqual([messageId]);
    await settleBackfill();
  });

  test("immediately excludes a corrupted own wrap from hits, counts, references and hydration", async () => {
    await prisma.orm.public.MessageConversationKeys.where({
      id: originalOwnerWrap.id,
    }).updateFirst({ encryptedKey: "corrupt-wrap" });
    try {
      expect(await searchIds(ownerId)).toEqual([]);
      expect(
        await countMessageSearchCandidates(await searchInput(ownerId))
      ).toBe(0);
      expect(
        await hydrateSearchMessageCandidates({
          conversationId,
          membershipWindows,
          messages: [{ id: messageId, revision: 1 }],
          userId: ownerId,
        })
      ).toEqual([]);
      expect(
        await listMessageSearchReferences({
          ...(await searchInput(ownerId)),
          kind: "link",
        })
      ).toEqual([]);
      expect(await searchIds(peerId)).toEqual([messageId]);
      const pendingCoverage = await readMessageSearchViewerEpochCoverage(
        conversationId,
        ownerId
      );
      expect(pendingCoverage.pending).toBe(1);
      await settleBackfill();
      expect(
        await readMessageSearchViewerEpochCoverage(conversationId, ownerId)
      ).toEqual({ pending: 0, unavailable: 1 });
    } finally {
      await prisma.orm.public.MessageConversationKeys.where({
        id: originalOwnerWrap.id,
      }).updateFirst({
        encryptedKey: originalOwnerWrap.encryptedKey,
        iv: originalOwnerWrap.iv,
      });
      await settleBackfill();
    }
    expect(await searchIds(ownerId)).toEqual([messageId]);
  });

  test("rejects a valid authenticated wrap containing a different root key", async () => {
    const wrongWrap = await wrapRootKey(
      owner.pair.privateKey,
      owner.pair.publicKey,
      conversationId,
      generateRootKey()
    );
    await prisma.orm.public.MessageConversationKeys.where({
      id: originalOwnerWrap.id,
    }).updateFirst({ encryptedKey: wrongWrap.ciphertext, iv: wrongWrap.iv });
    try {
      await settleBackfill();
      expect(await searchIds(ownerId)).toEqual([]);
      expect(await searchIds(peerId)).toEqual([messageId]);
      expect(
        await readMessageSearchViewerEpochCoverage(conversationId, ownerId)
      ).toEqual({ pending: 0, unavailable: 1 });
    } finally {
      await prisma.orm.public.MessageConversationKeys.where({
        id: originalOwnerWrap.id,
      }).updateFirst({
        encryptedKey: originalOwnerWrap.encryptedKey,
        iv: originalOwnerWrap.iv,
      });
      await settleBackfill();
    }
  });

  test("fences recovery generations and refuses a stale proof after revalidation", async () => {
    const oldProof =
      await prisma.orm.public.MessageSearchEpochReadability.where({
        wrapId: originalOwnerWrap.id,
      }).first();
    if (!oldProof) {
      throw new Error("Expected an authenticated epoch proof");
    }
    await prisma.orm.public.MessageSearchAccountState.create({
      recoveryGeneration: 1,
      userId: ownerId,
    });
    expect(await searchIds(ownerId)).toEqual([]);
    expect(await searchIds(peerId)).toEqual([messageId]);
    await settleBackfill();
    await persistSearchDocument({
      conversationId,
      epochProofs: [{ ...oldProof, readable: false }],
      keyEpoch: 1,
      messageId,
      outboxId,
      references: [],
      revision: 1,
      terms: [
        { gramKeys: messageSearchGramKeys("needle"), normalized: "needle" },
      ],
    });
    const current = await prisma.orm.public.MessageSearchEpochReadability.where(
      { wrapId: originalOwnerWrap.id }
    ).first();
    expect(current?.recoveryGeneration).toBe(1);
    expect(current?.readable).toBe(true);
    expect(await searchIds(ownerId)).toEqual([messageId]);
  });

  test("does not trust a recoverable backup paired with a different stored public key", async () => {
    await prisma.orm.public.MessageIdentities.where({
      userId: ownerId,
    }).updateFirst({ publicKey: peer.identity.publicKey });
    try {
      await settleBackfill();
      expect(await searchIds(ownerId)).toEqual([]);
      expect(await searchIds(peerId)).toEqual([messageId]);
    } finally {
      await prisma.orm.public.MessageIdentities.where({
        userId: ownerId,
      }).updateFirst({ publicKey: owner.identity.publicKey });
      await settleBackfill();
    }
  });

  test("verifies legacy DM wraps without wrapper metadata using the peer public key", async () => {
    const legacyWrap = await wrapRootKey(
      owner.pair.privateKey,
      peer.pair.publicKey,
      conversationId,
      rootKey
    );
    await prisma.orm.public.MessageConversationKeys.where({
      id: originalOwnerWrap.id,
    }).updateFirst({
      encryptedKey: legacyWrap.ciphertext,
      iv: legacyWrap.iv,
      wrapperPublicKey: null,
      wrapperUserId: null,
    });
    try {
      await settleBackfill();
      expect(await searchIds(ownerId)).toEqual([messageId]);
      expect(
        await readMessageSearchViewerEpochCoverage(conversationId, ownerId)
      ).toEqual({ pending: 0, unavailable: 0 });
    } finally {
      await prisma.orm.public.MessageConversationKeys.where({
        id: originalOwnerWrap.id,
      }).updateFirst({
        encryptedKey: originalOwnerWrap.encryptedKey,
        iv: originalOwnerWrap.iv,
        wrapperPublicKey: owner.identity.publicKey,
        wrapperUserId: ownerId,
      });
      await settleBackfill();
    }
  });

  test("refreshes a viewer backup even when a peer already completed shared indexing", async () => {
    await prisma.orm.public.MessageIdentities.where({
      userId: ownerId,
    }).updateFirst({ masterKeyHash: "f".repeat(64) });
    await settleBackfill();
    expect(await searchIds(ownerId)).toEqual([]);
    expect(await searchIds(peerId)).toEqual([messageId]);
    const identity = await prisma.orm.public.MessageIdentities.where({
      userId: ownerId,
    }).first();
    if (!identity) {
      throw new Error("Missing identity for legacy refresh fixture");
    }
    const refreshed = await commitMessageIdentityBackupRefresh({
      ...owner.identity,
      expectedUpdatedAt: fromPrismaDateTime(identity.updatedAt),
      nextUpdatedAt: new Date(Date.now() + 1),
    });
    expect(refreshed.status).toBe("updated");
    if (refreshed.status === "updated") {
      expect(refreshed.repairConversationIds).toContain(conversationId);
    }
    await settleBackfill();
    expect(await searchIds(ownerId)).toEqual([messageId]);
    expect(await searchIds(peerId)).toEqual([messageId]);
  });

  test("settles unused epochs and deletes their derived proofs with their wraps", async () => {
    const fanout = await wrapRootKeyForMembers(
      owner.pair.privateKey,
      [owner, peer].map((member) => ({
        publicKeyBase64: member.identity.publicKey,
        userId: member.identity.userId,
      })),
      conversationId,
      generateRootKey()
    );
    await prisma.orm.public.MessageConversationKeys.createAll(
      fanout.wrapped.map((wrap) => ({
        conversationId,
        encryptedKey: wrap.encryptedKey.ciphertext,
        iv: wrap.encryptedKey.iv,
        ownerUserId: wrap.userId,
        version: 2,
        wrapperPublicKey: owner.identity.publicKey,
        wrapperUserId: ownerId,
      }))
    );
    await settleBackfill();
    expect(
      await readMessageSearchViewerEpochCoverage(conversationId, ownerId)
    ).toEqual({ pending: 0, unavailable: 0 });
    await prisma.orm.public.MessageConversationKeys.where({
      conversationId,
      version: 2,
    }).deleteAndCount();
    expect(
      await prisma.orm.public.MessageSearchEpochReadability.where({
        conversationId,
        keyEpoch: 2,
      }).all()
    ).toEqual([]);
  });

  test("rolls back proofs, documents and references when an artifact write fails", async () => {
    const proof = await prisma.orm.public.MessageSearchEpochReadability.where({
      wrapId: originalOwnerWrap.id,
    }).first();
    if (!proof) {
      throw new Error("Expected a verified proof before the fault");
    }
    const failedOutboxId = crypto.randomUUID();
    await prisma.orm.public.MessageSearchOutbox.create({
      changeSequence: 1,
      conversationId,
      id: failedOutboxId,
      kind: "upsert",
      messageId,
      revision: 1,
    });
    await expect(
      persistSearchDocument({
        conversationId,
        epochProofs: [{ ...proof, readable: false }],
        keyEpoch: 1,
        messageId,
        outboxId: failedOutboxId,
        references: [
          { kind: "link", ordinal: 0 },
          { kind: "link", ordinal: 0 },
        ],
        revision: 1,
        terms: [
          {
            gramKeys: messageSearchGramKeys("rollback-only"),
            normalized: "rollback-only",
          },
        ],
      })
    ).rejects.toThrow();
    const restoredProof =
      await prisma.orm.public.MessageSearchEpochReadability.where({
        wrapId: originalOwnerWrap.id,
      }).first();
    expect(restoredProof?.readable).toBe(true);
    const failedOutbox = await prisma.orm.public.MessageSearchOutbox.where({
      id: failedOutboxId,
    }).first();
    expect(failedOutbox?.completedAt).toBeNull();
    expect(
      await prisma.orm.public.MessageSearchTerms.where({
        conversationId,
        normalized: "rollback-only",
      }).all()
    ).toEqual([]);
    expect(await searchIds(ownerId)).toEqual([messageId]);
  });

  test("caps failing outbox retries and keeps later work runnable", async () => {
    const repairIds = Array.from({ length: 100 }, () => crypto.randomUUID());
    await prisma.orm.public.MessageSearchOutbox.createAll(
      repairIds.map((id, index) => ({
        attempts: 8,
        changeSequence: 1,
        conversationId,
        createdAt: toPrismaDateTime(
          new Date(Date.UTC(2020, 0, 1, 0, 0, index))
        ),
        id,
        kind: "upsert",
        messageId,
        revision: 1,
      }))
    );
    const runnableId = crypto.randomUUID();
    await prisma.orm.public.MessageSearchOutbox.create({
      changeSequence: 1,
      conversationId,
      createdAt: toPrismaDateTime(new Date("2026-10-10T00:00:00.000Z")),
      id: runnableId,
      kind: "upsert",
      messageId,
      revision: 1,
    });

    const runnable = await listRunnableMessageSearchOutbox({
      includeBackfill: true,
      limit: 100,
      maxAttempts: 8,
    });
    expect(runnable.map((row) => row.id)).toContain(runnableId);
    expect(runnable.map((row) => row.id)).not.toContain(repairIds[0]);

    const attempts = await Promise.all(
      Array.from({ length: 8 }, () =>
        recordMessageSearchOutboxFailure(runnableId, 8)
      )
    );
    expect(
      attempts.toSorted((left, right) => (left ?? 0) - (right ?? 0))
    ).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(await recordMessageSearchOutboxFailure(runnableId, 8)).toBeNull();
    expect(
      await prisma.orm.public.MessageSearchOutbox.where({ id: runnableId })
        .select("attempts", "completedAt")
        .first()
    ).toEqual({ attempts: 8, completedAt: null });
  });

  test("removing the resetting member's wraps leaves the peer's old epoch searchable", async () => {
    await prisma.orm.public.MessageConversationKeys.where({
      conversationId,
      ownerUserId: ownerId,
    }).deleteAndCount();
    await prisma.orm.public.MessageIdentities.where({
      userId: ownerId,
    }).deleteAndCount();
    expect(await searchIds(ownerId)).toEqual([]);
    expect(await searchIds(peerId)).toEqual([messageId]);
    expect(
      await prisma.orm.public.MessageSearchEpochReadability.where({
        conversationId,
        userId: ownerId,
      }).all()
    ).toEqual([]);
  });
});
