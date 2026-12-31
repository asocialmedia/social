import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  mock,
  test,
} from "bun:test";

import {
  closePrisma,
  linkLifecycleMedia,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";
import {
  DeleteBucketPolicyCommand,
  DeleteObjectCommand,
  PutBucketPolicyCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { SQL } from "bun";

import { ASMOB_BUCKET, asmobClient } from "@/lib/media/object-storage";

const owner = crypto.randomUUID();
const viewer = crypto.randomUUID();
const photo = new Uint8Array([1, 2, 3, 4]);
const rateKeys = new Set<string>();
let conversationId: string;
let mediaId: string;
let objectKey: string;

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({ result: { user: { id: viewer } } }),
}));
const { GET } = await import("./route");

function open(grantId: string) {
  return GET(
    new Request("https://example.test/open", {
      headers: { "X-View-Once-Grant": grantId },
    }),
    { params: Promise.resolve({ id: conversationId, mediaId }) }
  );
}

function grant(id: string) {
  return prisma.orm.public.MessageViewOnceGrants.where({ id }).first();
}

beforeAll(async () => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error(
      "Run view-once media tests with bun run test --integration."
    );
  }

  await prisma.orm.public.Users.createAll(
    [owner, viewer].map((id) => ({ displayName: id, id, username: id }))
  );
});

beforeEach(async () => {
  conversationId = crypto.randomUUID();
  mediaId = crypto.randomUUID();
  objectKey = `view-once-integration/${mediaId}.png`;
  await prisma.orm.public.MessageConversations.create({
    _type: "DM",
    id: conversationId,
  });
  await prisma.orm.public.MessageConversationMembers.createAll(
    [owner, viewer].map((userId) => ({ conversationId, userId }))
  );
  const message = await prisma.orm.public.Messages.create({
    ciphertext: "view-once fixture",
    conversationId,
    creationSequence: 1,
    iv: "fixture",
    keyEpoch: 1,
    ratchetIndex: 0,
    senderId: owner,
  });
  await prisma.orm.public.PostMedia.create({
    detectedMime: "image/png",
    id: mediaId,
    messageConversationId: conversationId,
    messageLifecycleProtected: true,
    messageViewOnce: true,
    mimeType: "image/png",
    publishedKey: objectKey,
    size: 999,
    status: "READY",
    url: `/api/media/${mediaId}`,
    userId: owner,
  });
  await prisma.transaction((transaction) =>
    linkLifecycleMedia(
      {
        conversationId,
        mediaIds: [],
        messageId: message.id,
        protect: true,
        userId: owner,
        viewOnceMediaIds: [mediaId],
      },
      transaction
    )
  );
  await asmobClient.send(
    new PutObjectCommand({ Body: photo, Bucket: ASMOB_BUCKET, Key: objectKey })
  );
});

afterEach(async () => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    return;
  }
  await asmobClient.send(
    new DeleteObjectCommand({ Bucket: ASMOB_BUCKET, Key: objectKey })
  );
  await prisma.orm.public.PostMedia.where({ id: mediaId }).deleteAndCount();
  await prisma.orm.public.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  const window = Math.floor(Date.now() / 60_000);
  rateKeys.add(`ratelimit:message-view-once-open:${viewer}:${window}`);
  rateKeys.add(`ratelimit:message-view-once-open:${viewer}:${window - 1}`);
  await redis.del(...rateKeys);
  rateKeys.clear();
});

afterAll(async () => {
  if (process.env.ASM_TEST_CONTAINERS === "1") {
    await prisma.orm.public.Users.where((user) =>
      user.id.in([owner, viewer])
    ).deleteAndCount();
  }
  redis.disconnect();
  asmobClient.destroy();
  await closePrisma();
});

test("streams the stored object length instead of the original upload length", async () => {
  const grantId = crypto.randomUUID();
  const response = await open(grantId);
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Length")).toBe("4");
  expect(response.headers.get("Content-Type")).toBe("image/png");
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(photo);
  expect(await grant(grantId)).toMatchObject({ status: "ACTIVE" });
});

test("a real access change between object retrieval and activation withholds the bytes", async () => {
  const grantId = crypto.randomUUID();
  const middlewareName = "recordMemberLeaving";
  asmobClient.middlewareStack.add(
    (handleRequest, context) => async (args) => {
      const result = await handleRequest(args);
      if (context.commandName === "GetObjectCommand") {
        await prisma.orm.public.MessageConversationMembers.where({
          conversationId,
          userId: viewer,
        }).updateFirst({
          leftAt: toPrismaDateTime(new Date()),
        });
      }
      return result;
    },
    { name: middlewareName, step: "initialize" }
  );
  try {
    const response = await open(grantId);
    expect(response.status).toBe(410);
    expect(await response.json()).toMatchObject({
      error: "This photo is no longer available",
    });
    expect(await grant(grantId)).toBeNull();
  } finally {
    asmobClient.middlewareStack.remove(middlewareName);
  }
});

async function denyObjectReads() {
  await asmobClient.send(
    new PutBucketPolicyCommand({
      Bucket: ASMOB_BUCKET,
      Policy: JSON.stringify({
        Statement: [
          {
            Action: "s3:GetObject",
            Effect: "Deny",
            Principal: "*",
            Resource: `arn:aws:s3:::${ASMOB_BUCKET}/${objectKey}`,
          },
        ],
        Version: "2012-10-17",
      }),
    })
  );
}

test("a RustFS access denial releases the grant and returns a safe retryable response", async () => {
  const grantId = crypto.randomUUID();
  await denyObjectReads();
  try {
    const response = await open(grantId);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "This photo couldn't be opened. Try again.",
    });
    expect(await grant(grantId)).toBeNull();
  } finally {
    await asmobClient.send(
      new DeleteBucketPolicyCommand({ Bucket: ASMOB_BUCKET })
    );
  }
});

test("simultaneous RustFS and PostgreSQL failures keep the grant recoverable and return a safe response", async () => {
  const grantId = crypto.randomUUID();
  await using sql = new SQL(process.env.DATABASE_URL ?? "");
  await sql.file(`${import.meta.dir}/reject-grant-deletion.sql`);
  try {
    await denyObjectReads();
    const response = await open(grantId);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "This photo couldn't be opened. Try again.",
    });
    expect(await grant(grantId)).toMatchObject({ status: "RESERVED" });
  } finally {
    await sql.file(`${import.meta.dir}/restore-grant-deletion.sql`);
    await asmobClient.send(
      new DeleteBucketPolicyCommand({ Bucket: ASMOB_BUCKET })
    );
  }
});

test("the exhausted Redis request budget prevents creation of a grant", async () => {
  const grantId = crypto.randomUUID();
  const window = Math.floor(Date.now() / 60_000);
  for (const next of [window, window + 1]) {
    rateKeys.add(`ratelimit:message-view-once-open:${viewer}:${next}`);
  }
  await Promise.all(
    [...rateKeys].map((key) => redis.set(key, "240", "EX", 65))
  );
  const response = await open(grantId);
  expect(response.status).toBe(429);
  expect(await grant(grantId)).toBeNull();
});
