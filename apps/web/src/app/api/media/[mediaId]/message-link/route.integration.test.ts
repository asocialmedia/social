import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Message media binding tests");
let viewer: string | null;
let owner: string;
let other: string;
let conversationId: string;
let secondConversationId: string;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { POST } = await import("./route");
const tables = prisma.orm.public;
const media = tables.PostMedia;

beforeEach(async () => {
  [owner, other] = await Promise.all([users.create(), users.create()]);
  viewer = owner;
  const [first, second] = await tables.MessageConversations.createAll([{}, {}]);
  conversationId = first.id;
  secondConversationId = second.id;
  await tables.MessageConversationMembers.createAll([
    { conversationId, unreadCount: 0, userId: owner },
    { conversationId: secondConversationId, unreadCount: 0, userId: owner },
  ]);
});
afterEach(async () => {
  await media.where((row) => row.userId.in([owner, other])).deleteAndCount();
  await tables.MessageConversations.where((row) =>
    row.id.in([conversationId, secondConversationId])
  ).deleteAndCount();
  await users.clean();
});
afterAll(closePrisma);

type MediaCreate = Parameters<typeof media.create>[0];
const create = (fields: Partial<MediaCreate> = {}) =>
  media.create({
    _type: "IMAGE",
    status: "READY",
    url: "",
    userId: owner,
    ...fields,
  });
const link = (mediaId: string, destination: unknown = conversationId) =>
  POST(
    new Request("http://localhost/api/media/link", {
      body: JSON.stringify({ conversationId: destination }),
      method: "POST",
    }),
    { params: Promise.resolve({ mediaId }) }
  );

test("unauthenticated requests, nonmembers, and invalid input cannot change a row", async () => {
  const row = await create();
  viewer = null;
  const unauthorized = await link(row.id);
  expect(unauthorized.status).toBe(401);
  viewer = other;
  const forbidden = await link(row.id);
  expect(forbidden.status).toBe(403);
  viewer = owner;
  const invalid = await link(row.id, 42);
  expect(invalid.status).toBe(400);
  expect(await media.first({ id: row.id })).toMatchObject({
    messageConversationId: null,
  });
});

test("binds owned media and allows repeated links into the same conversation", async () => {
  const row = await create();
  const first = await link(row.id);
  expect(await first.json()).toEqual({ linked: true, mediaId: row.id });
  expect(await media.first({ id: row.id })).toMatchObject({
    messageConversationId: conversationId,
  });
  const repeat = await link(row.id);
  expect(await repeat.json()).toEqual({ linked: true, mediaId: row.id });
});

test("foreign, dead and already-bound rows remain unchanged", async () => {
  const [foreign, deleted, rejected, bound] = await Promise.all([
    create({ userId: other }),
    create({ status: "DELETED" }),
    create({ status: "REJECTED" }),
    create({ messageConversationId: secondConversationId }),
  ]);
  const rows = [foreign, deleted, rejected, bound];
  const responses = await Promise.all(rows.map((row) => link(row.id)));
  expect(responses.map((response) => response.status)).toEqual([
    200, 200, 200, 200,
  ]);
  expect(
    await Promise.all(responses.map((response) => response.json()))
  ).toEqual(rows.map(({ id }) => ({ linked: false, mediaId: id })));
  expect(await Promise.all(rows.map(({ id }) => media.first({ id })))).toEqual(
    rows
  );
});
