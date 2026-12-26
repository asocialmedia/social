import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, toPrismaDateTime } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Secure delivery tests");
const tables = prisma.orm.public;
let viewer: string | null;
let owner: string;
let peer: string;
let outsider: string;
let conversationId: string;
const day = (number: number) =>
  toPrismaDateTime(new Date(Date.UTC(2026, 0, number)));

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { POST } = await import("./route");

beforeEach(async () => {
  [owner, peer, outsider] = await Promise.all([
    users.create(),
    users.create(),
    users.create(),
  ]);
  viewer = owner;
  ({ id: conversationId } = await tables.MessageConversations.create({
    _type: "DEN",
    ownerId: owner,
  }));
  await tables.MessageConversationMembers.createAll([
    { conversationId, createdAt: day(1), role: "OWNER", userId: owner },
    { conversationId, createdAt: day(2), role: "MEMBER", userId: peer },
  ]);
});
afterEach(async () => {
  await tables.MessageConversations.where({
    id: conversationId,
  }).deleteAndCount();
  await users.clean();
});
afterAll(closePrisma);

const post = (command: unknown, origin = "http://localhost") =>
  POST(
    new Request("http://localhost/api/messages/secure", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(command),
    }),
    { params: Promise.resolve({ id: conversationId }) }
  );

test("secure delivery is disabled unless a local service is configured", async () => {
  const old = process.env.ASM_RELAY_PORT;
  try {
    delete process.env.ASM_RELAY_PORT;
    const response = await post({});
    expect(response.status).toBe(404);
  } finally {
    if (old) {
      process.env.ASM_RELAY_PORT = old;
    }
  }
});

test.skipIf(!process.env.ASM_RELAY_TEST)(
  "local relay confines delivery to authenticated active members",
  async () => {
    const read = { op: "read", after: 0, device: "phone" };
    viewer = null;
    expect(await post(read)).toHaveProperty("status", 401);
    viewer = outsider;
    expect(await post(read)).toHaveProperty("status", 404);
    viewer = owner;
    expect(await post(read, "https://elsewhere.invalid")).toHaveProperty(
      "status",
      403
    );
    expect(await post({ ...read, actor: peer })).toHaveProperty("status", 400);
    expect(await post({ payload: "x".repeat(1_000_001) })).toHaveProperty(
      "status",
      413
    );
    const packet = {
      recipient: peer,
      device: "phone",
      ciphertext: "ab".repeat(80),
    };
    const send = { op: "append", id: "first", expected: 0, packets: [packet] };
    expect(
      await post({ ...send, packets: [{ ...packet, recipient: outsider }] })
    ).toHaveProperty("status", 404);
    expect(await post(send)).toHaveProperty("status", 200);
    expect(await post(send)).toHaveProperty("status", 200);
    const own = await post(read);
    expect(await own.json()).toMatchObject({ items: [], head: 1 });
    viewer = peer;
    const inbox = await post(read);
    expect(await inbox.json()).toMatchObject({
      items: [{ sender: owner, ciphertext: packet.ciphertext }],
    });
    await tables.MessageConversationMembers.where({
      conversationId,
      userId: peer,
    }).updateFirst({ leftAt: day(4) });
    expect(await post(read)).toHaveProperty("status", 404);
    viewer = owner;
    expect(await post(send)).toHaveProperty("status", 404);
  }
);
