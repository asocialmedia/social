import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, toPrismaDateTime } from "@asm/db";

import { pairingCode } from "@/lib/messages/secure/delivery";
import {
  createSigningKey,
  signCommand,
} from "@/lib/messages/secure/device-proof";
import { verifyDirectory } from "@/lib/messages/secure/directory";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Secure delivery tests");
const tables = prisma.orm.public;
let ownerKeys: CryptoKeyPair;
let peerKeys: CryptoKeyPair;
let viewer: string | null;
let owner: string;
let peer: string;
let outsider: string;
let conversationId: string;
const day = (number: number) =>
  toPrismaDateTime(new Date(Date.UTC(2026, 0, number)));

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { POST } = await import("./route");

beforeEach(async () => {
  [ownerKeys, peerKeys] = await Promise.all([
    createSigningKey(),
    createSigningKey(),
  ]);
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

const raw = (command: unknown, origin = "http://localhost") =>
  POST(
    new Request("http://localhost/api/messages/secure", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(command),
    }),
    { params: Promise.resolve({ id: conversationId }) }
  );

const group = () => ({
  format: "asm-den-mls-v1" as const,
  owner,
  version: 0,
  id: "36ad4932-fd0f-427b-880d-9c02c789f03f",
  members: [
    { user: owner, device: "phone" },
    { user: peer, device: "phone" },
  ],
});

const post = async (command: unknown, origin?: string) => {
  const signed = await signCommand(
    viewer === peer ? peerKeys : ownerKeys,
    viewer ?? "guest",
    "phone",
    conversationId,
    command,
    command &&
      typeof command === "object" &&
      "op" in command &&
      ["append", "read", "download", "upload", "clearDelivered"].includes(
        String(command.op)
      )
      ? group()
      : undefined
  );
  return raw(signed, origin);
};

async function verifyRestrictedWrites(
  request: (command: unknown) => Promise<Response>,
  batch: object
) {
  const restriction = await tables.SafetyCases.create({
    subjectId: owner,
    status: "restricted",
    decidedAt: toPrismaDateTime(new Date()),
    target: `account:${owner}`,
    category: "Other",
    detail: "Restricted messaging",
    explanation: "",
  });
  try {
    await tables.SafetyEvents.create({
      caseId: restriction.id,
      version: 1,
      action: "restrictMessaging",
      reason: "Temporary restriction",
    });
    expect(await request(batch)).toHaveProperty("status", 403);
    expect(
      await request({
        op: "upload",
        chunk: { id: "blocked", index: 0, part: "file", data: "AQID" },
      })
    ).toHaveProperty("status", 403);
    expect(
      await request({ op: "read", after: 0, device: "phone" })
    ).toHaveProperty("status", 200);
  } finally {
    await tables.SafetyCases.where({ id: restriction.id }).deleteAndCount();
  }
}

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
    expect(await raw(read)).toHaveProperty("status", 403);
    const enroll = { op: "enroll", fingerprint: "ab".repeat(32) };
    const enrollment = await signCommand(
      ownerKeys,
      owner,
      "phone",
      conversationId,
      enroll
    );
    expect(await raw(enrollment)).toHaveProperty("status", 200);
    expect(await raw(enrollment)).toHaveProperty("status", 409);
    expect(
      await raw(
        await signCommand(peerKeys, owner, "phone", conversationId, read)
      )
    ).toHaveProperty("status", 403);
    expect(
      await raw(await signCommand(ownerKeys, owner, "phone", "elsewhere", read))
    ).toHaveProperty("status", 403);
    viewer = peer;
    expect(await raw(enrollment)).toHaveProperty("status", 403);
    expect(
      await post({ ...enroll, fingerprint: "cd".repeat(32) })
    ).toHaveProperty("status", 200);
    viewer = owner;
    expect(await post({ op: "devices", owner: outsider })).toHaveProperty(
      "status",
      404
    );
    const signedLookup = await signCommand(
      ownerKeys,
      owner,
      "phone",
      conversationId,
      { op: "devices", owner: peer }
    );
    const listing = await raw(signedLookup);
    expect(listing.status).toBe(200);
    const result = await listing.clone().json();
    await verifyDirectory(
      process.env.NEXT_PUBLIC_ASM_DIRECTORY_KEY,
      listing.headers.get("x-asm-directory"),
      signedLookup,
      peer,
      result.devices
    );
    expect(await listing.json()).toMatchObject({
      devices: [{ device: "phone", fingerprint: "cd".repeat(32) }],
    });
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
    expect(await post({ ...send, id: "stale" })).toHaveProperty("status", 412);
    expect(await post({ ...send, expected: 1 })).toHaveProperty("status", 409);
    const own = await post(read);
    expect(await own.json()).toMatchObject({ items: [], head: 1 });
    viewer = peer;
    const inbox = await post(read);
    expect(await inbox.json()).toMatchObject({
      items: [{ sender: owner, ciphertext: packet.ciphertext }],
    });

    expect(await post({ op: "revoke", device: "phone" })).toHaveProperty(
      "status",
      200
    );
    expect(await post(read)).toHaveProperty("status", 403);
    expect(
      await post({ ...enroll, fingerprint: "cd".repeat(32) })
    ).toHaveProperty("status", 403);
    viewer = owner;
    expect(await post({ ...send, id: "second", expected: 1 })).toHaveProperty(
      "status",
      412
    );
    viewer = peer;
    await tables.MessageConversationMembers.where({
      conversationId,
      userId: peer,
    }).updateFirst({ leftAt: day(4) });
    expect(await post(read)).toHaveProperty("status", 404);
    viewer = owner;
    expect(await post(send)).toHaveProperty("status", 404);
  }
);

test.skipIf(!process.env.ASM_RELAY_TEST)(
  "linking requires approval by an active device on the same account",
  async () => {
    const first = { op: "enroll", fingerprint: "12".repeat(32) };
    const second = { op: "enroll", fingerprint: "34".repeat(32) };
    const tablet = await createSigningKey();
    const link = async () =>
      raw(await signCommand(tablet, owner, "tablet", conversationId, second));
    expect(await post(first)).toHaveProperty("status", 200);
    expect(await link()).toHaveProperty("status", 403);
    const code = JSON.parse(
      await pairingCode(owner, "tablet", second.fingerprint, tablet)
    );
    expect(
      await post({
        op: "approve",
        device: code.device,
        key: code.key,
        fingerprint: code.fingerprint,
      })
    ).toHaveProperty("status", 200);
    expect(await link()).toHaveProperty("status", 200);
    const read = await signCommand(tablet, owner, "tablet", conversationId, {
      op: "read",
      device: "phone",
      after: 0,
    });
    expect(await raw(read)).toHaveProperty("status", 403);
    viewer = peer;
    expect(
      await post({ op: "enroll", fingerprint: "35".repeat(32) })
    ).toHaveProperty("status", 200);
    viewer = owner;
    const expanded = {
      ...group(),
      format: "asm-den-mls-v2" as const,
      members: [...group().members, { user: owner, device: "tablet" }],
    };
    const send = async (packets: unknown[]) =>
      raw(
        await signCommand(
          ownerKeys,
          owner,
          "phone",
          conversationId,
          { op: "append", expected: 0, id: "group", packets },
          expanded
        )
      );
    const packet = {
      recipient: peer,
      device: "phone",
      ciphertext: "a4".repeat(48),
    };
    const linked = { ...packet, recipient: owner, device: "tablet" };
    expect(await send([packet])).toHaveProperty("status", 403);
    expect(
      await send([packet, { ...linked, ciphertext: "b5".repeat(48) }])
    ).toHaveProperty("status", 403);
    expect(await send([packet, linked])).toHaveProperty("status", 200);
    const readLinked = async () =>
      raw(
        await signCommand(
          tablet,
          owner,
          "tablet",
          conversationId,
          { op: "read", device: "tablet", after: 0 },
          expanded
        )
      );
    const copy = await readLinked();
    expect(await copy.json()).toMatchObject({
      head: 1,
      items: [
        { sender: owner, senderDevice: "phone", ciphertext: packet.ciphertext },
      ],
    });
    const original = await post({ op: "read", device: "phone", after: 0 });
    expect(await original.json()).toMatchObject({ head: 0, items: [] });
    expect(await post({ op: "revoke", device: "tablet" })).toHaveProperty(
      "status",
      200
    );
    expect(await link()).toHaveProperty("status", 403);
    expect(await readLinked()).toHaveProperty("status", 403);
  }
);

test.skipIf(!process.env.ASM_RELAY_TEST)(
  "file reads require the committed recipient device and current membership",
  async () => {
    const enroll = { op: "enroll", fingerprint: "45".repeat(32) };
    expect(await post(enroll)).toHaveProperty("status", 200);
    viewer = peer;
    expect(
      await post({ ...enroll, fingerprint: "46".repeat(32) })
    ).toHaveProperty("status", 200);
    viewer = owner;
    const chunk = {
      id: "media",
      index: 0,
      part: "file",
      data: "A".repeat(699_051),
    };
    expect(
      await post({ op: "upload", chunk: { ...chunk, name: "secret.jpg" } })
    ).toHaveProperty("status", 400);
    expect(await post({ op: "upload", chunk })).toHaveProperty("status", 200);
    const send = {
      op: "append",
      id: chunk.id,
      expected: 0,
      files: { file: 524_291, thumbnail: 0 },
      packets: [
        { recipient: peer, device: "phone", ciphertext: "ab".repeat(48) },
      ],
    };
    await verifyRestrictedWrites(post, send);
    expect(await post(send)).toHaveProperty("status", 412);
    const download = { op: "download", seq: 1, part: "file", index: 0 };
    expect(await post(download)).toHaveProperty("status", 404);
    expect(
      await post({ op: "upload", chunk: { ...chunk, index: 1, data: "AQID" } })
    ).toHaveProperty("status", 200);
    expect(await post(send)).toHaveProperty("status", 200);
    viewer = peer;
    const clear = { op: "clearDelivered", through: 1, id: chunk.id };
    expect(
      await raw(
        await signCommand(peerKeys, peer, "phone", conversationId, clear)
      )
    ).toHaveProperty("status", 403);
    expect(await post({ ...clear, device: "other" })).toHaveProperty(
      "status",
      400
    );
    const firstClear = await post(clear);
    expect(await firstClear.json()).toEqual({ cleared: 1 });
    const retry = await post(clear);
    expect(await retry.json()).toEqual({ cleared: 0 });
    const afterClear = await post({ op: "read", device: "phone", after: 0 });
    expect(await afterClear.json()).toEqual({
      items: [],
      head: 1,
      more: false,
    });
    const response = await post(download);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ data: chunk.data });
    await tables.MessageConversationMembers.where({
      conversationId,
      userId: peer,
    }).updateFirst({ leftAt: day(4) });
    expect(await post(download)).toHaveProperty("status", 404);
    expect(await post(clear)).toHaveProperty("status", 404);
  }
);

test.skipIf(!process.env.ASM_RELAY_TEST)(
  "a Den rejects unscoped packets, mismatched devices and stale membership versions",
  async () => {
    expect(
      await post({ op: "enroll", fingerprint: "49".repeat(32) })
    ).toHaveProperty("status", 200);
    const read = { op: "read", device: "phone", after: 0 };
    const unscoped = await signCommand(
      ownerKeys,
      owner,
      "phone",
      conversationId,
      read
    );
    expect(await raw(unscoped)).toHaveProperty("status", 403);
    expect(await post(read)).toHaveProperty("status", 200);
    const packet = {
      recipient: peer,
      device: "other",
      ciphertext: "01".repeat(60),
    };
    expect(
      await post({ op: "append", expected: 0, id: "wrong", packets: [packet] })
    ).toHaveProperty("status", 403);
    const before = await signCommand(
      ownerKeys,
      owner,
      "phone",
      conversationId,
      read,
      group()
    );
    await tables.MessageConversations.where({ id: conversationId }).updateFirst(
      { membershipSeq: 2 }
    );
    expect(await raw(before)).toHaveProperty("status", 403);
    const refreshed = await signCommand(
      ownerKeys,
      owner,
      "phone",
      conversationId,
      read,
      { ...group(), version: 2 }
    );
    expect(await raw(refreshed)).toHaveProperty("status", 200);
  }
);

test.skipIf(!process.env.ASM_RELAY_TEST)(
  "DM prekeys and inboxes remain distinct from signed group rosters",
  async () => {
    await tables.MessageConversations.where({ id: conversationId }).updateFirst(
      { _type: "DM", ownerId: null }
    );
    const direct = async (command: unknown) =>
      raw(
        await signCommand(
          viewer === peer ? peerKeys : ownerKeys,
          viewer ?? "guest",
          "phone",
          conversationId,
          command
        )
      );
    expect(
      await direct({ op: "enroll", fingerprint: "85".repeat(32) })
    ).toHaveProperty("status", 200);
    viewer = peer;
    expect(
      await direct({ op: "enroll", fingerprint: "86".repeat(32) })
    ).toHaveProperty("status", 200);
    const approval = {
      op: "deliveryConsent",
      action: "approve",
      membershipSeq: 0,
      version: 1,
    };
    const firstApproval = await direct(approval);
    expect(await firstApproval.json()).toMatchObject({
      version: 0,
      approved: 1,
    });
    viewer = owner;
    const activation = await direct(approval);
    expect(await activation.json()).toMatchObject({
      version: 1,
      approved: 2,
    });
    viewer = peer;
    const prekey = "a1".repeat(128);
    expect(
      await direct({ op: "publish", device: "phone", prekey })
    ).toHaveProperty("status", 200);
    viewer = owner;
    const claim = await direct({
      op: "claim",
      owner: peer,
      device: "phone",
      id: "init",
    });
    expect(await claim.json()).toEqual({ prekey });
    const packet = {
      recipient: peer,
      device: "phone",
      ciphertext: "a3".repeat(48),
    };
    const batch = { op: "append", id: "first", expected: 0, packets: [packet] };
    expect(await post(batch)).toHaveProperty("status", 403);
    await verifyRestrictedWrites(direct, batch);
    expect(await direct(batch)).toHaveProperty("status", 200);
    viewer = peer;
    const inbox = await direct({ op: "read", device: "phone", after: 0 });
    expect(await inbox.json()).toMatchObject({
      items: [{ sender: owner, ciphertext: packet.ciphertext }],
    });
    const cleared = await direct({
      op: "clearDelivered",
      through: 1,
      id: batch.id,
    });
    expect(await cleared.json()).toEqual({ cleared: 1 });
  }
);

test.skipIf(!process.env.ASM_RELAY_TEST)(
  "only active enrolled devices can consent to a private Den and replay cannot approve twice",
  async () => {
    const command = {
      op: "deliveryConsent",
      action: "approve",
      membershipSeq: 0,
      version: 2,
    };
    const sign = (actor: string, keys: CryptoKeyPair) =>
      signCommand(keys, actor, "phone", conversationId, command, group());
    expect(await raw(await sign(owner, ownerKeys))).toHaveProperty(
      "status",
      403
    );
    expect(
      await post({ op: "enroll", fingerprint: "a1".repeat(32) })
    ).toHaveProperty("status", 200);
    expect(await post(command)).toHaveProperty("status", 403);
    const signed = await sign(owner, ownerKeys);
    const first = await raw(signed);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({
      version: 0,
      mine: true,
      required: 2,
      approved: 1,
    });
    expect(await raw(signed)).toHaveProperty("status", 409);
    viewer = peer;
    expect(
      await post({ op: "enroll", fingerprint: "b2".repeat(32) })
    ).toHaveProperty("status", 200);
    const wrong = await signCommand(
      peerKeys,
      peer,
      "phone",
      conversationId,
      { ...command, version: 1 },
      group()
    );
    expect(await raw(wrong)).toHaveProperty("status", 409);
    const activated = await raw(await sign(peer, peerKeys));
    expect(activated.status).toBe(200);
    expect(await activated.json()).toEqual({
      version: 2,
      mine: true,
      required: 2,
      approved: 2,
    });
    const saved = await tables.MessageConversations.where({
      id: conversationId,
    }).first();
    expect(saved?.privateDeliveryVersion).toBe(2);
  }
);
