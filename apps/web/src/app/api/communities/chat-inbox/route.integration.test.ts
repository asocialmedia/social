import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, rawExecute } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

import hideRooms from "./test-sql/hide-rooms.sql" with { type: "text" };
import restoreRooms from "./test-sql/restore-rooms.sql" with { type: "text" };

const users = disposableUsers("Community chat inbox tests");
const tables = prisma.orm.public;
const featureFlag = process.env.COMMUNITY_CHAT_ENABLED;
let viewer: string | null;
let reader: string;
let communityIds: string[];

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { GET } = await import("./route");

function readInbox(share = false) {
  const url = new URL("https://asm.test/api/communities/chat-inbox");
  if (share) {
    url.searchParams.set("share", "1");
  }
  return GET(new Request(url));
}

beforeEach(async () => {
  viewer = await users.create();
  reader = viewer;
  communityIds = [];
  process.env.COMMUNITY_CHAT_ENABLED = "true";
});
afterEach(async () => {
  if (communityIds.length) {
    await tables.Communities.where((row) =>
      row.id.in(communityIds)
    ).deleteAndCount();
  }
  await users.clean();
  if (featureFlag === undefined) {
    delete process.env.COMMUNITY_CHAT_ENABLED;
  } else {
    process.env.COMMUNITY_CHAT_ENABLED = featureFlag;
  }
});
afterAll(closePrisma);

async function community(ownerId: string) {
  const created = await tables.Communities.create({
    _type: "PRIVATE",
    description: "Inbox fixture",
    name: "Inbox fixture",
    ownerId,
    slug: `inbox-${crypto.randomUUID()}`,
  });
  communityIds.push(created.id);
  return created.id;
}

test("requires authentication and honors the chat rollout gate", async () => {
  viewer = null;
  const guest = await readInbox();
  expect(guest.status).toBe(401);
  viewer = reader;
  process.env.COMMUNITY_CHAT_ENABLED = "false";
  const closed = await readInbox();
  expect(closed.status).toBe(404);
});

test("returns only the reader's joined community and persisted unread state without shared caching", async () => {
  const owner = await users.create();
  const [joined, pending] = await Promise.all([
    community(owner),
    community(owner),
  ]);
  await tables.CommunityMembers.createAll([
    {
      communityId: joined,
      role: "PARTICIPANT",
      status: "ACTIVE",
      userId: reader,
    },
    {
      communityId: pending,
      role: "PARTICIPANT",
      status: "PENDING",
      userId: reader,
    },
  ]);
  const room = await tables.CommunityChatRooms.create({
    channelType: "TEXT",
    communityId: joined,
    creatorId: owner,
    kind: "CHANNEL",
    name: "General",
    nextSequence: 1n,
    slug: "general",
  });
  await tables.CommunityChatMessages.create({
    changeSequence: 1n,
    payload: { text: "New message", type: "text" },
    roomId: room.id,
    senderId: owner,
    sequence: 1n,
  });
  await Promise.all(
    [false, true].map(async (share) => {
      const response = await readInbox(share);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("vary")).toBe("Cookie");
      expect(await response.json()).toEqual({
        communities: [
          {
            community: expect.objectContaining({ id: joined }),
            hasUnread: true,
          },
        ],
      });
    })
  );
});

test("returns a generic retryable error when PostgreSQL cannot query the inbox", async () => {
  await rawExecute(hideRooms);
  try {
    const response = await readInbox();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "Couldn't load community chats",
    });
  } finally {
    await rawExecute(restoreRooms);
  }
  const recovered = await readInbox();
  expect(await recovered.json()).toEqual({ communities: [] });
});
