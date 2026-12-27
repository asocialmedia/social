import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

import { hashPasswordWithScrypt, hybridSessionStore } from "@asm/auth/core";
import {
  closePrisma,
  redis,
  prisma,
  createCommunityChatThread,
  createCommunityChatChannel,
  getCommunityChatMessages,
  updateCommunityChatThreadInvitations,
} from "@asm/db";
import { encryptMessage, decryptMessage } from "@asm/messages";

import {
  createSigningKey,
  signCommand,
} from "../src/lib/messages/secure/device-proof";
import {
  directory,
  verifyDirectory,
} from "../src/lib/messages/secure/directory";
import type { Roster } from "../src/lib/messages/secure/roster";
import { disposableUsers } from "../src/lib/test-support/disposable-users";

assert.equal(process.env.ASM_TEST_PILOT, "1");
assert.equal(process.env.ASM_TEST_WITNESS, "1");
assert.equal(process.env.NODE_ENV, "test");
assert.ok(
  ["localhost", "127.0.0.1"].includes(
    new URL(process.env.DATABASE_URL ?? "").hostname
  )
);
const expanded = process.argv.includes("--dm-and-den");
const users = disposableUsers("Delivery pilot");
const tables = prisma.orm.public;
const room = expanded
  ? `c${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`
  : crypto.randomUUID();
const den = crypto.randomUUID();
const other = crypto.randomUUID();

async function listen(server: ReturnType<typeof createServer>) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return String(address.port);
}
const auth = new URL(process.env.ASM_TEST_AUTH_ORIGIN ?? "");
assert.equal(auth.protocol, "http:");
assert.equal(auth.hostname, "127.0.0.1");
async function authenticate(
  path: "sign-in/email" | "sign-out",
  body: object,
  cookie?: string
) {
  const response = await fetch(new URL(`/api/auth/${path}`, auth), {
    method: "POST",
    redirect: "error",
    headers: {
      origin: process.env.APP_URL ?? "http://localhost:3000",
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
  await response.body?.cancel();
  assert.equal(response.status, 200);
  return {
    bearer: response.headers.get("set-auth-token"),
    cookie: response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; "),
  };
}
const reserve = createServer();
const port = await listen(reserve);
const closed = once(reserve, "close");
reserve.close();
await closed;
const origin = `http://127.0.0.1:${port}`;
const server = spawn(
  "node",
  [
    "../../node_modules/next/dist/bin/next",
    "start",
    "-H",
    "127.0.0.1",
    "-p",
    port,
  ],
  {
    cwd: "apps/web",
    env: {
      ...process.env,
      NODE_ENV: "production",
      APP_URL: origin,
      AUTH_INTERNAL_URL: auth.origin,
      ASM_COMMUNITY_DELIVERY: expanded ? "private-threads" : undefined,
      COMMUNITY_CHAT_ENABLED: "true",
      COMMUNITY_CHAT_WRITES_ENABLED: "true",
      ASM_DELIVERY_PILOT_ROOM: undefined,
      ASM_DELIVERY_PILOT_ROOMS: expanded ? undefined : [room, den].join(","),
      ASM_DELIVERY_SCOPE: expanded ? "dm-and-den" : undefined,
    },
    stdio: "inherit",
  }
);
const url = (id: string) => `${origin}/api/messages/conversations/${id}`;
const enroll = () => ({
  op: "enroll",
  fingerprint: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
    "hex"
  ),
});
async function status(request: Promise<{ response: Response }>) {
  const { response } = await request;
  await response.body?.cancel();
  return response.status;
}
async function participant() {
  const id = await users.create();
  const password = crypto.randomUUID();
  const legacy = JSON.stringify({
    hash: await hashPasswordWithScrypt(password),
  });
  const email = `${id}@asocialmedia.local`;
  await tables.Users.where({ id }).updateFirst({
    email,
    emailVerified: true,
    passwordHash: legacy,
  });
  await tables.Accounts.create({
    accountId: id,
    userId: id,
    providerId: "credential",
    password: legacy,
  });
  const { cookie, bearer } = await authenticate("sign-in/email", {
    email,
    password,
  });
  assert.ok(bearer);
  assert.ok(cookie.includes("session_token="));
  const account = await tables.Accounts.select("password")
    .where({ userId: id })
    .first();
  assert.ok(account?.password?.startsWith("$argon2id$"));
  const keys = await createSigningKey();
  const device = crypto.randomUUID();
  return {
    id,
    device,
    cookie,
    async post(
      command: object,
      target: string = room,
      source = origin,
      group?: Roster
    ) {
      const signed = await signCommand(
        keys,
        id,
        device,
        target,
        command,
        group
      );
      const response = await fetch(`${url(target)}/secure`, {
        method: "POST",
        headers: {
          ...(expanded
            ? { authorization: `Bearer ${bearer}`, "x-asm-client": "mobile" }
            : { cookie }),
          origin: source,
          "content-type": "application/json",
        },
        body: JSON.stringify(signed),
        redirect: "error",
      });
      return { response, signed };
    },
  };
}
try {
  const [a, b, outsider] = await Promise.all([
    participant(),
    participant(),
    participant(),
  ]);
  await tables.MessageConversations.createAll([
    { id: room },
    { id: other },
    { id: den, _type: "DEN", ownerId: a.id },
  ]);
  await tables.MessageConversationMembers.createAll(
    [room, den, other].flatMap((conversationId) =>
      [a, b].map((user) => ({ conversationId, userId: user.id }))
    )
  );
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (server.exitCode !== null) {
      throw new Error("Pilot exited before startup");
    }
    // oxlint-disable-next-line no-await-in-loop -- Wait for the local app to bind its port.
    const ready = await fetch(`${url(room)}/lifecycle`, {
      method: "HEAD",
    }).catch(() => null);
    if (ready) {
      break;
    }
    // oxlint-disable-next-line no-await-in-loop -- Bound the startup probes.
    await delay(250);
  }
  {
    const response = await fetch(`${url(room)}/lifecycle`, {
      headers: { cookie: a.cookie },
    });
    assert.equal(response.status, 200);
    const snapshot = await response.json();
    assert.equal(snapshot.privateDeliveryPilot, true);
  }
  const key = crypto.getRandomValues(new Uint8Array(32));
  const payload = { type: "text" as const, content: "Saved before switching" };
  const legacySend = async (index: number) => {
    const sealed = await encryptMessage(key, a.id, index, room, payload);
    return fetch(`${url(room)}/messages`, {
      method: "POST",
      headers: {
        cookie: a.cookie,
        origin,
        "content-type": "application/json",
      },
      body: JSON.stringify(sealed),
    });
  };
  const accepted = await legacySend(0);
  assert.equal(accepted.status, 201);
  const list = { op: "devices", owner: a.id };
  const otherState = await fetch(`${url(other)}/lifecycle`, {
    headers: { cookie: a.cookie },
  });
  assert.equal(otherState.status, 200);
  const snapshot = await otherState.json();
  assert.equal(snapshot.privateDeliveryPilot, expanded ? true : undefined);
  assert.equal(snapshot.privateDeliveryVersion, undefined);
  assert.equal(await status(outsider.post(list, other)), 404);
  assert.equal(await status(a.post(list, room, "https://wrong.invalid")), 403);
  assert.equal(await status(outsider.post(list)), 404);
  assert.equal(await status(a.post(enroll())), 200);
  assert.equal(await status(b.post(enroll())), 200);
  const { response, signed } = await b.post(list);
  assert.equal(response.status, 200);
  const { devices } = directory.parse(await response.json());
  assert.ok(
    await verifyDirectory(
      process.env.NEXT_PUBLIC_ASM_DIRECTORY_KEY,
      response.headers.get("x-asm-directory"),
      signed,
      a.id,
      devices
    )
  );
  const approve = {
    op: "deliveryConsent",
    action: "approve",
    version: 1,
    membershipSeq: 0,
  };
  const first = await a.post(approve);
  assert.equal(first.response.status, 200);
  const firstState = await first.response.json();
  assert.equal(firstState.version, 0);
  const second = await b.post(approve);
  assert.equal(second.response.status, 200);
  const secondState = await second.response.json();
  assert.equal(secondState.version, 1);
  const active = await tables.MessageConversations.where({ id: room }).first();
  const excluded = await tables.MessageConversations.where({
    id: other,
  }).first();
  assert.equal(active?.privateDeliveryVersion, 1);
  assert.equal(excluded?.privateDeliveryVersion, 0);
  const blocked = await legacySend(1);
  assert.equal(blocked.status, 409);
  const reason = await blocked.json();
  assert.equal(reason.code, "PRIVATE_DELIVERY_REQUIRED");
  const history = await fetch(`${url(room)}/messages`, {
    headers: { cookie: b.cookie },
  });
  assert.equal(history.status, 200);
  const page = await history.json();
  assert.equal(page.messages.length, 1);
  assert.deepEqual(
    await decryptMessage(key, a.id, room, page.messages[0]),
    payload
  );
  const ciphertext = "a3".repeat(48);
  const batch = {
    op: "append",
    id: "first",
    expected: 0,
    packets: [{ recipient: b.id, device: b.device, ciphertext }],
  };
  assert.equal(await status(a.post(batch)), 200);
  const inbox = await b.post({ op: "read", device: b.device, after: 0 });
  assert.equal(inbox.response.status, 200);
  const delivered = await inbox.response.json();
  assert.equal(delivered.items.length, 1);
  assert.equal(delivered.items[0].ciphertext, ciphertext);
  assert.equal(delivered.items[0].sender, a.id);
  const group: Roster = {
    format: "asm-den-mls-v1",
    id: crypto.randomUUID(),
    owner: a.id,
    version: 0,
    members: [a, b].map(({ id, device }) => ({ user: id, device })),
  };
  const denApproval = { ...approve, version: 2 };
  assert.equal(await status(a.post(denApproval, den, origin, group)), 200);
  const switched = await b.post(denApproval, den, origin, group);
  assert.equal(switched.response.status, 200);
  const denState = await switched.response.json();
  assert.equal(denState.version, 2);
  const denText = "b4".repeat(48);
  const denBatch = {
    ...batch,
    packets: [{ recipient: b.id, device: b.device, ciphertext: denText }],
  };
  assert.equal(await status(a.post(denBatch, den, origin, group)), 200);
  const read = { op: "read", device: b.device, after: 0 };
  assert.equal(await status(b.post(read, den)), 403);
  const denInbox = await b.post(read, den, origin, group);
  const denDelivery = await denInbox.response.json();
  assert.equal(denDelivery.items.length, 1);
  assert.equal(denDelivery.items[0].ciphertext, denText);
  const original = await b.post(read);
  assert.deepEqual(await original.response.json(), delivered);
  assert.equal(await status(a.post(list, other)), expanded ? 200 : 404);
  if (expanded) {
    const untouched = await b.post(read, other);
    assert.equal(untouched.response.status, 200);
    const inboxState = await untouched.response.json();
    assert.deepEqual(inboxState.items, []);
    const otherPayload = await encryptMessage(key, a.id, 0, other, payload);
    const ordinary = await fetch(`${url(other)}/messages`, {
      method: "POST",
      headers: {
        cookie: a.cookie,
        origin,
        "content-type": "application/json",
      },
      body: JSON.stringify(otherPayload),
    });
    assert.equal(ordinary.status, 201);
  }
  // Community requests share the same auth burst budget as the DM and Den checks.
  await delay(Number(process.env.AUTH_BURST_RATE_LIMIT_WINDOW_MS ?? 5000));
  const community = await tables.Communities.create({
    _type: "PRIVATE",
    activeMemberCount: 3,
    description: "Private delivery test",
    name: "Community delivery",
    ownerId: a.id,
    slug: `test${crypto.randomUUID().slice(0, 8)}`,
  });
  try {
    await tables.CommunityMembers.createAll([
      {
        communityId: community.id,
        userId: a.id,
        role: "OWNER",
        status: "ACTIVE",
      },
      {
        communityId: community.id,
        userId: b.id,
        role: "PARTICIPANT",
        status: "ACTIVE",
      },
      {
        communityId: community.id,
        userId: outsider.id,
        role: "MODERATOR",
        status: "ACTIVE",
      },
    ]);
    const channel = await createCommunityChatChannel({
      communityId: community.id,
      creatorId: a.id,
      channelType: "TEXT",
      name: "discussion",
    });
    const thread = await createCommunityChatThread({
      channelId: channel.id,
      creatorId: a.id,
      clientId: crypto.randomUUID(),
      inviteeUserIds: [b.id],
      name: "Invited",
      starterContent: "Ordinary starter",
      visibility: "PRIVATE",
    });
    const discover = (cookie: string) =>
      fetch(`${url(thread.id)}/secure`, { headers: { cookie } });
    const initialAccess = await discover(a.cookie);
    assert.equal(initialAccess.status, expanded ? 200 : 404);
    const staff = await discover(outsider.cookie);
    assert.equal(staff.status, 404);
    if (expanded) {
      const roster = await initialAccess.json();
      assert.deepEqual(roster.members.toSorted(), [a.id, b.id].toSorted());
      const verified = {
        ...group,
        version: roster.version,
        id: crypto.randomUUID(),
      };
      assert.equal(await status(outsider.post(list, thread.id)), 404);
      assert.equal(
        await status(a.post(denApproval, thread.id, origin, verified)),
        403
      );
      assert.equal(
        await status(a.post(denBatch, thread.id, origin, verified)),
        200
      );
      const received = await b.post(read, thread.id, origin, verified);
      assert.equal(received.response.status, 200);
      const deliveredThread = await received.response.json();
      assert.equal(deliveredThread.items.length, 1);
      assert.equal(deliveredThread.items[0].ciphertext, denText);
      const change = { actorId: a.id, roomId: thread.id };
      await updateCommunityChatThreadInvitations({
        ...change,
        removeUserIds: [b.id],
      });
      assert.equal(
        await status(b.post(read, thread.id, origin, verified)),
        404
      );
      await updateCommunityChatThreadInvitations({
        ...change,
        addUserIds: [b.id],
      });
      assert.equal(
        await status(b.post(read, thread.id, origin, verified)),
        403
      );
      const fresh = await discover(b.cookie);
      const changed = await fresh.json();
      assert.notEqual(changed.version, verified.version);
      const rejoined = {
        ...verified,
        id: crypto.randomUUID(),
        version: changed.version,
      };
      const reopened = await b.post(read, thread.id, origin, rejoined);
      const recent = await reopened.response.json();
      assert.deepEqual(recent.items, []);
      await tables.CommunityChatRooms.where({ id: thread.id }).updateFirst({
        locked: true,
      });
      assert.equal(
        await status(a.post(denBatch, thread.id, origin, rejoined)),
        403
      );
      const ordinary = await getCommunityChatMessages({
        roomId: thread.id,
        userId: b.id,
      });
      assert.equal(ordinary.messages.length, 1);
      console.log(
        "Community private thread verified roster isolation, moderator exclusion, removal, reinvitation, lock and ordinary history"
      );
    }
  } finally {
    await tables.Communities.where({ id: community.id }).deleteAndCount();
  }
  await authenticate("sign-out", {}, a.cookie);
  assert.equal(await status(a.post(list)), 401);
  console.log(
    expanded
      ? "Expanded DM and Den opt-in verified separate inboxes, membership and unchanged ordinary sends in an unactivated room"
      : "Production pilot verified simultaneous DM and Den isolation, origin, membership, signed directory, unanimous activation, legacy decryption, delivery and session revocation"
  );
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    const stopped = once(server, "exit");
    server.kill();
    await stopped;
  }
  await tables.MessageConversations.where((row) =>
    row.id.in([room, den, other])
  ).deleteAndCount();
  await users.clean();
  hybridSessionStore.destroy();
  redis.disconnect();
  await closePrisma();
}
