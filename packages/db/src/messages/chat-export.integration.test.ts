import { afterAll, beforeAll, expect, test } from "bun:test";

// oxlint-disable no-await-in-loop -- Sequential cryptography, database mutations and bounded streams preserve ordering and memory limits.
import { requireLifecycleValue } from "@asm/messages";
import {
  deriveMasterKey,
  encryptMessage,
  encryptWithMasterKey,
  exportPrivateKeyJwk,
  exportPublicKeyJwk,
  generateIdentityKeyPair,
  generateRootKey,
  publicKeyJwkToBase64,
  wrapRootKey,
} from "@asm/messages/crypto";
import {
  DeleteBucketPolicyCommand,
  HeadObjectCommand,
  PutBucketPolicyCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { unzipSync } from "fflate";

import { keys } from "../../keys";
import availableExport from "../../sql/messages/available-export.test.sql" with { type: "text" };
import { fromPrismaDateTime, toPrismaDateTime } from "../dates";
import prisma from "../prisma";
import { ASMOB_BUCKET, asmobClient } from "../storage";
import {
  assertChatExportScope,
  claimChatExport,
  requestChatExport,
} from "./chat-export";
import {
  eraseExpiredChatExports,
  getChatExportStream,
  processNextChatExport,
} from "./chat-export-worker";
import { rawQuery } from "./infrastructure/raw-sql";
import { clearChatHistory, endIncognito, startIncognito } from "./lifecycle";

const owner = `export-owner-${crypto.randomUUID()}`;
const peer = `export-peer-${crypto.randomUUID()}`;
const conversationId = crypto.randomUUID();
async function withDeniedStorage<T>(
  statement: Record<string, unknown>,
  run: () => Promise<T>
) {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error(
      "Run object-storage policy tests with bun run test --integration."
    );
  }
  await asmobClient.send(
    new PutBucketPolicyCommand({
      Bucket: ASMOB_BUCKET,
      Policy: JSON.stringify({
        Statement: [{ Effect: "Deny", Principal: "*", ...statement }],
        Version: "2012-10-17",
      }),
    })
  );
  try {
    return await run();
  } finally {
    await asmobClient.send(
      new DeleteBucketPolicyCommand({ Bucket: ASMOB_BUCKET })
    );
  }
}

beforeAll(async () => {
  const url = new URL(keys.DATABASE_URL);
  if (
    process.env.NODE_ENV === "production" ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.pathname !== "/asocialmedia"
  ) {
    throw new Error("Local development database required");
  }
  await prisma.orm.public.Users.createAll(
    [owner, peer].map((id) => ({ displayName: id, id, username: id }))
  );
  await prisma.orm.public.MessageConversations.create({
    changeSeq: 3,
    id: conversationId,
  });
  await prisma.orm.public.MessageConversationMembers.createAll(
    [owner, peer].map((userId) => ({ conversationId, userId }))
  );
  const [identity, wrapper] = await Promise.all([
    generateIdentityKeyPair(),
    generateIdentityKeyPair(),
  ]);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const masterKeyHash = "a".repeat(64);
  const master = await deriveMasterKey(masterKeyHash, salt, 100_000);
  const backup = await encryptWithMasterKey(
    master,
    JSON.stringify(await exportPrivateKeyJwk(identity.privateKey))
  );
  await prisma.orm.public.MessageIdentities.create({
    encryptedPrivateKey: `${backup.iv}.${backup.ciphertext}`,
    kdfIterations: 100_000,
    masterKeyHash,
    publicKey: publicKeyJwkToBase64(
      await exportPublicKeyJwk(identity.publicKey)
    ),
    salt: Buffer.from(salt).toString("base64"),
    userId: owner,
  });
  const root = generateRootKey();
  const wrap = await wrapRootKey(
    wrapper.privateKey,
    identity.publicKey,
    conversationId,
    root
  );
  await prisma.orm.public.MessageConversationKeys.create({
    conversationId,
    encryptedKey: wrap.ciphertext,
    iv: wrap.iv,
    ownerUserId: owner,
    version: 1,
    wrapperPublicKey: publicKeyJwkToBase64(
      await exportPublicKeyJwk(wrapper.publicKey)
    ),
  });
  for (const [index, text] of [
    "retained export content",
    "expired export content",
    "unreadable epoch",
  ].entries()) {
    const encrypted = await encryptMessage(root, peer, index, conversationId, {
      content: text,
      type: "text",
    });
    await prisma.orm.public.Messages.create({
      ...encrypted,
      conversationId,
      creationSequence: index + 1,
      expiresAt:
        index === 1 ? toPrismaDateTime(new Date(Date.now() - 1000)) : null,
      keyEpoch: index === 2 ? 2 : 1,
      senderId: peer,
    });
  }
  await startIncognito(conversationId, owner);
  const session = await prisma.orm.public.MessageIncognitoSessions.where({
    conversationId,
  }).first();
  await endIncognito(conversationId, peer, requireLifecycleValue(session).id);
});

afterAll(async () => {
  await prisma.orm.public.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await prisma.orm.public.Users.where((user) =>
    user.id.in([owner, peer])
  ).deleteAndCount();
});

test("an active export holds its durable cleanup pointer through the upload", async () => {
  const status = await requestChatExport(conversationId, owner, {
    includeMedia: false,
  });

  let observedKey: string | null = null;
  let locked = false;
  try {
    await processNextChatExport(
      {
        read: () => Promise.resolve(null),
        remove: () => Promise.resolve(),
        erasePrefix: () => Promise.resolve(true),
        async write(key) {
          const job = await prisma.orm.public.MessageExportJobs.where({
            id: status.id,
          }).first();
          if (job?.objectKey === key) {
            observedKey = key;
          }
          const available = await rawQuery<{ id: string }>(
            availableExport,
            [status.id],
            { id: "pg/text@1" }
          );
          locked = available.rows.length === 0;
        },
      },
      status.id
    );
    expect(observedKey).toBeTruthy();
    expect(locked).toBe(true);
  } finally {
    await prisma.orm.public.MessageExportJobs.where({
      id: status.id,
    }).deleteAndCount();
  }
});

test("export produces an authenticated TXT/JSON ZIP with only retained readable history and usage metadata", async () => {
  const status = await requestChatExport(conversationId, owner, {
    includeMedia: false,
  });
  expect(await processNextChatExport(undefined, status.id)).toBe(true);
  const job = await assertChatExportScope(status.id, owner, conversationId);
  expect(job.status).toBe("ready");
  const stream = await getChatExportStream(job);
  const zip = unzipSync(
    new Uint8Array(await new Response(stream).arrayBuffer())
  );
  const text = new TextDecoder().decode(zip["chat.txt"]);
  const json = new TextDecoder().decode(zip["chat.json"]);
  expect(text).toContain("retained export content");
  expect(text).not.toContain("expired export content");
  expect(text).not.toContain("unreadable epoch");
  expect(text).toContain("Message unavailable");
  const data = JSON.parse(json) as {
    messages: unknown[];
    systemEvents: { startedById: string }[];
  };
  expect(data.messages).toHaveLength(2);
  expect(data.systemEvents[0]?.startedById).toBe(owner);
  expect(fromPrismaDateTime(job.expiresAt).getTime()).toBeLessThanOrEqual(
    Date.now() + 60 * 60 * 1000
  );
  await expect(
    assertChatExportScope(status.id, peer, conversationId)
  ).rejects.toMatchObject({ status: 404 });
});

test("storage failure is sanitized and does not publish a ready artifact", async () => {
  const status = await requestChatExport(conversationId, owner, {
    includeMedia: false,
  });
  await withDeniedStorage(
    {
      Action: "s3:PutObject",
      Resource: `arn:aws:s3:::${ASMOB_BUCKET}/private/chat-exports/${status.id}/*`,
    },
    () => processNextChatExport(undefined, status.id)
  );
  const job = await prisma.orm.public.MessageExportJobs.where({
    id: status.id,
  }).first();
  expect(job?.status).toBe("failed");
  expect(job?.errorCode).toBe("EXPORT_UNAVAILABLE");
});

test("clearing revokes a previously generated export and leaves the peer history intact", async () => {
  const job = await prisma.orm.public.MessageExportJobs.where({
    conversationId,
    status: "ready",
  }).first();
  expect(job).not.toBeNull();
  await clearChatHistory(conversationId, owner, 3);
  await expect(
    assertChatExportScope(requireLifecycleValue(job).id, owner, conversationId)
  ).rejects.toMatchObject({ status: 410 });
  expect(
    await prisma.orm.public.Messages.where({ conversationId }).all()
  ).toHaveLength(3);
});

test("expiry erases orphaned attempt files as well as the published artifact", async () => {
  const status = await requestChatExport(conversationId, owner, {
    includeMedia: false,
  });
  const orphan = `private/chat-exports/${status.id}/interrupted-attempt.enc`;
  await asmobClient.send(
    new PutObjectCommand({
      Body: new Uint8Array([1, 2, 3]),
      Bucket: ASMOB_BUCKET,
      Key: orphan,
    })
  );
  await prisma.orm.public.MessageExportJobs.where({
    id: status.id,
  }).updateFirst({
    expiresAt: toPrismaDateTime(new Date(Date.now() - 1000)),
  });
  await eraseExpiredChatExports(undefined, status.id);
  await expect(
    asmobClient.send(
      new HeadObjectCommand({ Bucket: ASMOB_BUCKET, Key: orphan })
    )
  ).rejects.toMatchObject({ $metadata: { httpStatusCode: 404 } });
  expect(
    await prisma.orm.public.MessageExportJobs.where({ id: status.id }).first()
  ).toBeNull();
});

test("incomplete object cleanup keeps the durable job for retry", async () => {
  const status = await requestChatExport(conversationId, owner, {
    includeMedia: false,
  });
  await prisma.orm.public.MessageExportJobs.where({
    id: status.id,
  }).updateFirst({
    expiresAt: toPrismaDateTime(new Date(Date.now() - 1000)),
  });
  const prefix = `private/chat-exports/${status.id}/`;
  for (let offset = 0; offset <= 100; offset += 10) {
    await Promise.all(
      Array.from({ length: Math.min(10, 101 - offset) }, (_unused, index) =>
        asmobClient.send(
          new PutObjectCommand({
            Body: "orphaned export attempt",
            Bucket: ASMOB_BUCKET,
            Key: `${prefix}${offset + index}.enc`,
          })
        )
      )
    );
  }
  await eraseExpiredChatExports(undefined, status.id);
  expect(
    await prisma.orm.public.MessageExportJobs.where({ id: status.id }).first()
  ).not.toBeNull();
  await eraseExpiredChatExports(undefined, status.id);
  expect(
    await prisma.orm.public.MessageExportJobs.where({ id: status.id }).first()
  ).toBeNull();
});

test("a reclaimed export lease rejects a stale attempt token", async () => {
  const status = await requestChatExport(conversationId, owner, {
    includeMedia: false,
  });
  const first = requireLifecycleValue(await claimChatExport(status.id));
  await prisma.orm.public.MessageExportJobs.where({
    id: status.id,
  }).updateFirst({
    leaseUntil: toPrismaDateTime(new Date(Date.now() - 1000)),
  });
  const second = requireLifecycleValue(await claimChatExport(status.id));
  expect(second.artifactKey).not.toBe(first.artifactKey);
  await expect(
    assertChatExportScope(
      status.id,
      owner,
      conversationId,
      requireLifecycleValue(first.artifactKey)
    )
  ).rejects.toMatchObject({ code: "EXPORT_LEASE_LOST" });
  const current = await assertChatExportScope(
    status.id,
    owner,
    conversationId,
    requireLifecycleValue(second.artifactKey)
  );
  expect(current.status).toBe("processing");
});

test("storage deletion failure preserves the export cleanup record", async () => {
  const status = await requestChatExport(conversationId, owner, {
    includeMedia: false,
  });
  await prisma.orm.public.MessageExportJobs.where({
    id: status.id,
  }).updateFirst({
    expiresAt: toPrismaDateTime(new Date(Date.now() - 1000)),
  });
  const prefix = `private/chat-exports/${status.id}/`;
  await expect(
    withDeniedStorage(
      {
        Action: "s3:ListBucket",
        Condition: { StringLike: { "s3:prefix": `${prefix}*` } },
        Resource: `arn:aws:s3:::${ASMOB_BUCKET}`,
      },
      () => eraseExpiredChatExports(undefined, status.id)
    )
  ).rejects.toThrow("Chat export cleanup unavailable");
  expect(
    await prisma.orm.public.MessageExportJobs.where({ id: status.id }).first()
  ).not.toBeNull();
  await eraseExpiredChatExports(undefined, status.id);
});
