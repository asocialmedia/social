import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  activateViewOnceGrant,
  closePrisma,
  closeViewOnceGrant,
  createSubscriberConnection,
  linkLifecycleMedia,
  messageChannel,
  prisma,
  redis,
  reserveViewOnceMedia,
} from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("View-once receipt tests");
const tables = prisma.orm.public;
let viewer: string | null;
let sender: string;
let receiver: string;
let conversation: string;
let mediaId: string;
let grant: string;

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { GET, POST } = await import("./route");

beforeEach(async () => {
  [sender, receiver] = await Promise.all([users.create(), users.create()]);
  viewer = receiver;
  ({ id: conversation } = await tables.MessageConversations.create({}));
  await tables.MessageConversationMembers.createAll(
    [sender, receiver].map((userId) => ({
      conversationId: conversation,
      userId,
    }))
  );
  const message = await tables.Messages.create({
    ciphertext: "a protected photo",
    conversationId: conversation,
    creationSequence: 1,
    iv: "iv",
    senderId: sender,
  });
  mediaId = crypto.randomUUID();
  await tables.PostMedia.create({
    detectedMime: "image/png",
    id: mediaId,
    messageConversationId: conversation,
    messageLifecycleProtected: true,
    messageViewOnce: true,
    mimeType: "image/png",
    publishedKey: `receipt-fixture/${mediaId}`,
    size: 4,
    status: "READY",
    url: `/api/media/${mediaId}`,
    userId: sender,
  });
  await prisma.transaction((tx) =>
    linkLifecycleMedia(
      {
        conversationId: conversation,
        mediaIds: [],
        messageId: message.id,
        protect: true,
        userId: sender,
        viewOnceMediaIds: [mediaId],
      },
      tx
    )
  );
  grant = crypto.randomUUID();
  await reserveViewOnceMedia(conversation, mediaId, receiver, grant);
  expect(await activateViewOnceGrant(conversation, grant, receiver)).toBe(true);
});
afterEach(async () => {
  await tables.PostMedia.where({ id: mediaId }).deleteAndCount();
  await tables.MessageConversations.where({
    id: conversation,
  }).deleteAndCount();
  const window = Math.floor(Date.now() / 60_000);
  await redis.del(
    ...[receiver, sender, viewer ?? receiver].flatMap((id) =>
      [window - 1, window].flatMap((minute) => [
        `ratelimit:view-once-receipt-GET:${id}:${minute}`,
        `ratelimit:view-once-receipt-POST:${id}:${minute}`,
      ])
    )
  );
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

const options = () => ({
  params: Promise.resolve({ id: conversation, mediaId }),
});
const url = "http://localhost/api/messages/view-once/receipt";
const read = () => GET(new Request(url), options());
const acknowledge = (body = JSON.stringify({ grantId: grant })) =>
  POST(new Request(url, { body, method: "POST" }), options());

test("receipt reads require sign-in and reader access", async () => {
  viewer = null;
  const guest = await read();
  expect(guest.status).toBe(401);
  viewer = await users.create();
  const outsider = await read();
  expect(outsider.status).toBe(404);
});

test("a display acknowledgement writes one server time and broadcasts once through Redis", async () => {
  const subscriber = createSubscriberConnection();
  const channel = messageChannel(conversation);
  const marker = crypto.randomUUID();
  const receivedMarker = Promise.withResolvers<undefined>();
  const events: unknown[] = [];
  subscriber.on("message", (_channel, message) => {
    if (message === marker) {
      receivedMarker.resolve();
    } else {
      events.push(JSON.parse(message));
    }
  });
  try {
    await subscriber.subscribe(channel);
    const acknowledged = await acknowledge();
    expect(acknowledged.status).toBe(200);
    const { seenAt } = await acknowledged.json();
    expect(Number.isFinite(Date.parse(seenAt))).toBe(true);
    const repeated = await acknowledge();
    expect(await repeated.json()).toEqual({ seenAt, unavailable: true });
    viewer = sender;
    const receipt = await read();
    expect(receipt.headers.get("cache-control")).toBe("private, no-store");
    expect(await receipt.json()).toEqual({ seenAt, unavailable: false });
    await closeViewOnceGrant(grant, receiver);
    await tables.MessageMediaLinks.where({ mediaId }).deleteAndCount();
    const afterCleanup = await read();
    expect(await afterCleanup.json()).toEqual({ seenAt, unavailable: true });
    await redis.publish(channel, marker);
    const timeout = setTimeout(
      () => receivedMarker.reject(new Error("Did not receive Redis marker")),
      2000
    );
    try {
      await receivedMarker.promise;
      expect(events).toEqual([
        { conversationId: conversation, kind: "media.viewOnce.seen", mediaId },
      ]);
    } finally {
      clearTimeout(timeout);
    }
  } finally {
    subscriber.disconnect();
  }
});

test("malformed acknowledgement bodies cannot set the receipt", async () => {
  const invalid = await Promise.all([
    acknowledge("{"),
    acknowledge(JSON.stringify({ grantId: "invalid" })),
  ]);
  expect(invalid.map(({ status }) => status)).toEqual([400, 400]);
  viewer = sender;
  const response = await read();
  expect(await response.json()).toMatchObject({ seenAt: null });
});
