import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  consumeRateLimitSliding,
  createSubscriberConnection,
  messageChannel,
  prisma,
  redis,
} from "@asm/db";

import { DEN_TYPING_RATE_LIMIT } from "@/lib/messages/den-rate-limit";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Typing indicator tests");
const tables = prisma.orm.public;
const rule = DEN_TYPING_RATE_LIMIT;
let viewer: string | null;
let sender: string;
let peer: string;
let outsider: string;
let conversation: string;
const budget = (id: string) => `ratelimit:${rule.bucket}:${id}:sliding`;

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { POST } = await import("./route");

beforeEach(async () => {
  [sender, peer, outsider] = await Promise.all([
    users.create(),
    users.create(),
    users.create(),
  ]);
  viewer = sender;
  ({ id: conversation } = await tables.MessageConversations.create({}));
  await tables.MessageConversationMembers.createAll([
    { conversationId: conversation, userId: sender },
    { conversationId: conversation, userId: peer },
  ]);
});
afterEach(async () => {
  await redis.del(...[sender, peer, outsider].map(budget));
  await tables.MessageConversations.where({
    id: conversation,
  }).deleteAndCount();
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

const call = (id = conversation) =>
  POST(
    new Request("http://localhost/api/messages/typing", { method: "POST" }),
    {
      params: Promise.resolve({ id }),
    }
  );

test("requires a session and a real conversation membership", async () => {
  viewer = null;
  const guest = await call();
  viewer = outsider;
  const nonmember = await call();
  expect([guest.status, nonmember.status]).toEqual([401, 404]);
});

test("publishes one event for an accepted account and no event for the saturated account", async () => {
  const subscriber = createSubscriberConnection();
  const channel = messageChannel(conversation);
  const barrier = crypto.randomUUID();
  const seen = Promise.withResolvers<boolean>();
  const events: unknown[] = [];
  subscriber.on("message", (_channel, message) => {
    if (message === barrier) {
      seen.resolve(true);
    } else {
      events.push(JSON.parse(message));
    }
  });
  try {
    await subscriber.subscribe(channel);
    const seeded = await Promise.all(
      Array.from({ length: rule.limit }, () =>
        consumeRateLimitSliding({ ...rule, identifier: sender })
      )
    );
    expect(seeded.every(({ allowed }) => allowed)).toBe(true);
    const denied = await call();
    expect(denied.status).toBe(429);
    expect(Number(denied.headers.get("retry-after"))).toBeGreaterThan(0);
    const deniedBeforeLookup = await call(crypto.randomUUID());
    expect(deniedBeforeLookup.status).toBe(429);

    viewer = peer;
    const accepted = await call();
    expect(accepted.status).toBe(200);
    expect(await redis.zcard(budget(peer))).toBe(1);
    await redis.publish(channel, barrier);
    const timeout = setTimeout(
      () => seen.reject(new Error("No Redis marker received")),
      2000
    );
    try {
      await seen.promise;
      expect(events).toEqual([
        expect.objectContaining({
          conversationId: conversation,
          kind: "typing.started",
          userId: peer,
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  } finally {
    subscriber.disconnect();
  }
});
