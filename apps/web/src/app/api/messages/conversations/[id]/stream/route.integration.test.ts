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
  rawExecute,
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
import * as messageServer from "@/lib/messages/server";
import { disposableUsers } from "@/lib/test-support/disposable-users";

import hideMembers from "./test-sql/hide-members.sql" with { type: "text" };
import restoreMembers from "./test-sql/restore-members.sql" with { type: "text" };

// Service-backed coverage for the per-conversation stream.
// Exercise membership checks, frame delivery, and budget accounting against the disposable services.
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
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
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
    }).updateFirst({ leftAt: toPrismaDateTime(new Date()) });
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
  const channel = messageChannel(conversationId);
  expect(await redis.pubsub("NUMSUB", channel)).toEqual([channel, 0]);
  viewer = owner;
  const accepted = await GET(new Request("http://localhost/stream"), {
    params: Promise.resolve({ id: conversationId }),
  });
  expect(accepted.headers.get("content-type")).toBe("text/event-stream");
  const reader = accepted.body?.getReader();
  try {
    expect(await reader?.read()).toMatchObject({ done: false });
    expect(await redis.zcard(budget(owner))).toBe(1);
    expect(await redis.pubsub("NUMSUB", channel)).toEqual([channel, 1]);
  } finally {
    await reader?.cancel();
  }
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
    expect(delivered()).not.toContain("invalid JSON");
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

test.each([false, true])(
  "holds racing frames until PostgreSQL checks the roster (removed=%s)",
  async (removed) => {
    const { delivered, reader } = await openStream();
    const ready = Promise.withResolvers<boolean>();
    const readMembership = messageServer.isConversationMember;
    const probe = spyOn(
      messageServer,
      "isConversationMember"
    ).mockImplementation(async (id, userId) => {
      await ready.promise;
      return readMembership(id, userId);
    });
    try {
      await waitForFrame(delivered, "event: connected");
      const channel = messageChannel(conversationId);
      const frame = (id: string) =>
        serializeMessageEvent({
          conversationId,
          kind: "message.created",
          message: { ciphertext: id, id },
        });
      await redis.publish(
        channel,
        serializeMessageEvent({
          conversationId,
          kind: "den.membership.changed",
          membershipAction: "left",
          userId: member,
        })
      );
      await waitForFrame(delivered, "den.membership.changed");
      expect(probe).toHaveBeenCalledTimes(1);
      await redis
        .pipeline()
        .publish(channel, frame("held-first"))
        .publish(channel, frame("held-second"))
        .exec();
      expect(delivered()).not.toContain("held-first");
      if (removed) {
        await tables.MessageConversationMembers.where({
          conversationId,
          userId: member,
        }).updateFirst({ leftAt: toPrismaDateTime(new Date()) });
      }
      ready.resolve(true);
      if (removed) {
        await waitForFrame(delivered, "event: membership-ended");
        expect(delivered()).not.toContain("held-first");
        expect(delivered()).not.toContain("held-second");
      } else {
        await waitForFrame(delivered, "held-second");
        expect(delivered().indexOf("held-first")).toBeGreaterThan(-1);
        expect(delivered().indexOf("held-first")).toBeLessThan(
          delivered().indexOf("held-second")
        );
        expect(delivered()).not.toContain("event: membership-ended");
      }
    } finally {
      ready.resolve(true);
      probe.mockRestore();
      await reader.cancel();
    }
  }
);

test("a foreign announcement never queries the roster and a PostgreSQL query failure keeps the stream open", async () => {
  const { delivered, reader } = await openStream();
  const probe = spyOn(messageServer, "isConversationMember");
  try {
    await waitForFrame(delivered, "event: connected");
    const channel = messageChannel(conversationId);
    await redis.publish(
      channel,
      serializeMessageEvent({
        conversationId: "foreign-den",
        kind: "den.membership.changed",
        membershipAction: "member_removed",
        userId: owner,
      })
    );
    await waitForFrame(delivered, "foreign-den");
    expect(probe).not.toHaveBeenCalled();
    await rawExecute(hideMembers);
    try {
      await redis
        .pipeline()
        .publish(
          channel,
          serializeMessageEvent({
            conversationId,
            kind: "den.membership.changed",
            membershipAction: "member_removed",
            userId: owner,
          })
        )
        .publish(
          channel,
          serializeMessageEvent({
            conversationId,
            kind: "message.created",
            message: { ciphertext: "survived-db-failure", id: "survived" },
          })
        )
        .exec();
      await waitForFrame(delivered, "survived-db-failure");
      expect(probe).toHaveBeenCalledTimes(1);
      expect(delivered()).not.toContain("event: membership-ended");
    } finally {
      await rawExecute(restoreMembers);
    }
  } finally {
    probe.mockRestore();
    await reader.cancel();
  }
});

test("canceling while Redis subscribes releases the channel when the subscription arrives", async () => {
  const subscribed = Promise.withResolvers<boolean>();
  const returnSubscription = Promise.withResolvers<boolean>();
  const subscribe = databaseExports.subscribeToChannel;
  const gate = spyOn(databaseExports, "subscribeToChannel").mockImplementation(
    async (...args) => {
      const subscription = await subscribe(...args);
      subscribed.resolve(true);
      await returnSubscription.promise;
      return subscription;
    }
  );
  const channel = messageChannel(conversationId);
  try {
    const response = await GET(new Request("http://localhost/stream"), {
      params: Promise.resolve({ id: conversationId }),
    });
    const ready = await Promise.race([
      subscribed.promise,
      Bun.sleep(2000).then(() => false),
    ]);
    expect(ready).toBe(true);
    expect(await redis.pubsub("NUMSUB", channel)).toEqual([channel, 1]);
    await response.body?.cancel();
    returnSubscription.resolve(true);
    let subscribers = await redis.pubsub("NUMSUB", channel);
    const deadline = Date.now() + 2000;
    while (Number(subscribers.at(1)) !== 0 && Date.now() < deadline) {
      // oxlint-disable-next-line no-await-in-loop -- wait for the pending cleanup
      await Bun.sleep(20);
      // oxlint-disable-next-line no-await-in-loop -- inspect the channel after waiting
      subscribers = await redis.pubsub("NUMSUB", channel);
    }
    expect(subscribers).toEqual([channel, 0]);
  } finally {
    returnSubscription.resolve(true);
    gate.mockRestore();
  }
});
