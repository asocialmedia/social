import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  toPrismaDateTime,
  closePrisma,
  consumeRateLimitSliding,
  messageChannel,
  prisma,
  redis,
  serializeMessageEvent,
} from "@asm/db";

import {
  DEN_ACTIVITY_STREAM_RATE_LIMIT,
  DEN_STREAM_RATE_LIMIT,
} from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

// Service-backed coverage for the per-conversation stream.
// Unit keeps the race, hold-and-flush, and malformed-frame contracts against a
// fake subscriber. This file proves the same gate against real Redis pub/sub,
// real membership rows, and the real sliding budget, with unique identities.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run conversation stream integration tests with bun run test --integration."
  );
}

const users = disposableUsers("Conversation stream tests");
const tables = prisma.orm.public;
const rule = DEN_STREAM_RATE_LIMIT;
let viewer: string | null;
let member: string;
let owner: string;
let conversationId: string;
const budget = (id: string) => `ratelimit:${rule.bucket}:${id}:sliding`;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");

beforeEach(async () => {
  [member, owner] = await Promise.all([users.create(), users.create()]);
  viewer = member;
  ({ id: conversationId } = await tables.MessageConversations.create({
    _type: "DEN",
    ownerId: owner,
  }));
  await tables.MessageConversationMembers.createAll([
    { conversationId, role: "OWNER", userId: owner },
    { conversationId, role: "MEMBER", userId: member },
  ]);
});

afterEach(async () => {
  await redis.del(budget(member), budget(owner));
  await tables.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await users.clean();
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

async function openStream(id = conversationId): Promise<{
  delivered: () => string;
  reader: ReadableStreamDefaultReader<Uint8Array>;
  response: Response;
}> {
  const response = await GET(new Request("http://localhost/stream"), {
    params: Promise.resolve({ id }),
  });
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let text = "";
  const drain = (async () => {
    while (true) {
      // oxlint-disable-next-line no-await-in-loop -- a stream is read one chunk at a time by definition
      const { done, value } = await reader.read();
      if (done) {
        return;
      }
      text += decoder.decode(value, { stream: true });
    }
  })();
  void drain;
  return { delivered: () => text, reader, response };
}

test("refuses a non-member before subscribing", async () => {
  viewer = await users.create();
  const response = await GET(new Request("http://localhost/stream"), {
    params: Promise.resolve({ id: conversationId }),
  });
  expect(response.status).toBe(404);
});

test("greets a member and forwards a real Redis message", async () => {
  const { delivered, reader } = await openStream();
  try {
    await Bun.sleep(100);
    expect(delivered()).toContain("event: connected");
    await redis.publish(
      messageChannel(conversationId),
      serializeMessageEvent({
        conversationId,
        kind: "message.created",
        message: { ciphertext: "live-ciphertext", id: "m-live" },
      })
    );
    await Bun.sleep(150);
    expect(delivered()).toContain("live-ciphertext");
  } finally {
    await reader.cancel();
  }
});

test("stops delivering once the member is removed, and says so", async () => {
  const { delivered, reader } = await openStream();
  try {
    await Bun.sleep(100);
    await tables.MessageConversationMembers.where({
      conversationId,
      userId: member,
    }).update({ leftAt: toPrismaDateTime(new Date()) });
    await redis.publish(
      messageChannel(conversationId),
      serializeMessageEvent({
        conversationId,
        kind: "den.membership.changed",
        membershipAction: "member_removed",
        userId: owner,
      })
    );
    await Bun.sleep(250);
    expect(delivered()).toContain("event: membership-ended");
    const atClose = delivered().length;
    await redis.publish(
      messageChannel(conversationId),
      serializeMessageEvent({
        conversationId,
        kind: "message.created",
        message: { ciphertext: "after-removal", id: "m-late" },
      })
    );
    await Bun.sleep(150);
    expect(delivered().length).toBe(atClose);
    expect(delivered()).not.toContain("after-removal");
  } finally {
    await reader.cancel();
  }
});

test("429s a saturated account before subscribing and keeps budgets separate", async () => {
  const seeded = await Promise.all(
    Array.from({ length: rule.limit }, () =>
      consumeRateLimitSliding({ ...rule, identifier: member })
    )
  );
  expect(seeded.every(({ allowed }) => allowed)).toBe(true);
  const denied = await GET(new Request("http://localhost/stream"), {
    params: Promise.resolve({ id: conversationId }),
  });
  expect(denied.status).toBe(429);
  expect(Number(denied.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(denied.headers.get("content-type")).not.toBe("text/event-stream");
  viewer = owner;
  const accepted = await GET(new Request("http://localhost/stream"), {
    params: Promise.resolve({ id: conversationId }),
  });
  expect(accepted.headers.get("content-type")).toBe("text/event-stream");
  await accepted.body?.cancel();
  expect(await redis.zcard(budget(owner))).toBe(1);
});

test("is metered on its own bucket from the per-user activity stream", () => {
  expect(DEN_STREAM_RATE_LIMIT.bucket).not.toBe(
    DEN_ACTIVITY_STREAM_RATE_LIMIT.bucket
  );
});

test("ignores malformed frames and the viewer's own typing and read echoes", async () => {
  const { delivered, reader } = await openStream();
  try {
    await waitForFrame(delivered, "event: connected");
    const channel = messageChannel(conversationId);
    await redis
      .pipeline()
      .publish(channel, "invalid JSON")
      .publish(
        channel,
        JSON.stringify({
          conversationId: "foreign-conversation",
          kind: "den.membership.changed",
          membershipAction: "member_removed",
          userId: owner,
        })
      )
      .publish(
        channel,
        JSON.stringify({ kind: "typing.started", userId: member })
      )
      .publish(
        channel,
        JSON.stringify({
          conversationId,
          kind: "conversation.read",
          readAt: new Date().toISOString(),
          userId: member,
        })
      )
      .publish(
        channel,
        serializeMessageEvent({
          conversationId,
          kind: "den.membership.changed",
          membershipAction: "member_added",
          userId: member,
        })
      )
      .publish(
        channel,
        serializeMessageEvent({
          conversationId,
          kind: "message.created",
          message: { ciphertext: "after-check", id: "survivor" },
        })
      )
      .exec();
    await waitForFrame(delivered, "after-check");
    expect(delivered()).toContain("den.membership.changed");
    expect(delivered()).not.toContain("event: membership-ended");
    expect(delivered()).not.toContain("typing.started");
    expect(delivered()).not.toContain("conversation.read");
  } finally {
    await reader.cancel();
  }
});

async function waitForFrame(delivered: () => string, frame: string) {
  const deadline = Date.now() + 2000;
  while (!delivered().includes(frame) && Date.now() < deadline) {
    // oxlint-disable-next-line no-await-in-loop -- wait for pub/sub delivery
    await Bun.sleep(10);
  }
  expect(delivered()).toContain(frame);
}
