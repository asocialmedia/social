import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, toPrismaDateTime } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Den event tests");
const tables = prisma.orm.public;
let viewer: string | null;
let owner: string;
let reader: string;
let outsider: string;
let conversationId: string;
const day = (value: number) =>
  toPrismaDateTime(new Date(Date.UTC(2026, 0, value)));

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { GET } = await import("./route");

beforeEach(async () => {
  [owner, reader, outsider] = await Promise.all([
    users.create(),
    users.create(),
    users.create(),
  ]);
  viewer = reader;
  ({ id: conversationId } = await tables.MessageConversations.create({
    _type: "DEN",
    ownerId: owner,
  }));
  await tables.MessageConversationMembers.createAll([
    { conversationId, role: "OWNER", userId: owner },
    { conversationId, role: "MEMBER", userId: reader },
  ]);
});
afterEach(async () => {
  await tables.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await users.clean();
});
afterAll(closePrisma);

const fetchEvents = (id = conversationId) =>
  GET(new Request("http://localhost/api/messages/events"), {
    params: Promise.resolve({ id }),
  });

test("requires a session and conversation membership", async () => {
  viewer = null;
  const guest = await fetchEvents();
  viewer = outsider;
  const nonmember = await fetchEvents();
  expect([guest.status, nonmember.status]).toEqual([401, 404]);
});

test("DMs return an empty membership log", async () => {
  await tables.MessageConversations.where({ id: conversationId }).updateFirst({
    _type: "DM",
  });
  const response = await fetchEvents();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ events: [] });
});

test("a departed member sees only persisted events through their own departure, with ISO dates", async () => {
  await tables.MessageConversationMembers.where({
    conversationId,
    userId: reader,
  }).updateFirst({ leftAt: day(3) });
  await tables.MessageConversationMembershipEvents.createAll([
    { action: "CREATED", actorId: owner, conversationId, createdAt: day(1) },
    { action: "JOINED", actorId: reader, conversationId, createdAt: day(2) },
    { action: "LEFT", actorId: reader, conversationId, createdAt: day(3) },
    { action: "JOINED", actorId: outsider, conversationId, createdAt: day(4) },
  ]);
  const response = await fetchEvents();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    events: [
      expect.objectContaining({
        action: "CREATED",
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
      expect.objectContaining({
        action: "JOINED",
        createdAt: "2026-01-02T00:00:00.000Z",
      }),
      expect.objectContaining({
        action: "LEFT",
        createdAt: "2026-01-03T00:00:00.000Z",
      }),
    ],
  });
  viewer = owner;
  const active = await fetchEvents();
  const body = await active.json();
  expect(body.events).toHaveLength(4);
});
