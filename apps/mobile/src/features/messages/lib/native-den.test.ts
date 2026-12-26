import { expect, test } from "bun:test";

import { nativeDen, savedDenGroups } from "./native-den";
import type { Client, Enrollment } from "./native-thread";

const packet = { fingerprint: `${"f".repeat(43)}=`, bytes: "encoded" };
const devices = {
  alice: crypto.randomUUID(),
  bob: crypto.randomUUID(),
  second: crypto.randomUUID(),
};
const den = { owner: "alice", members: ["alice", "bob"], version: 4 };
const other = {
  user: "bob",
  device: devices.bob,
  version: 4,
  room: "room",
  packet,
};
const offer = JSON.stringify(other);
function setup() {
  const calls: string[] = [];
  const signed: object[] = [];
  const exportsToDevice: object[] = [];
  const data = new Map<string, string>();
  const config = { revoked: false, pending: false };
  const client: Client = {
    prekey: () => Promise.reject(new Error("Unexpected DM prekey")),
    transfer: () => Promise.reject(new Error("Unexpected transfer")),
    mailbox: (_id, _room, command) => {
      if (!("op" in command)) {
        throw new Error("Missing operation");
      }
      calls.push(String(command.op));
      if (command.op === "history") {
        return Promise.resolve({ lines: [], more: false });
      }
      if (command.op === "read") {
        return Promise.resolve(
          config.pending ? { lines: [], batch: {} } : { lines: [] }
        );
      }
      if (command.op === "export") {
        exportsToDevice.push(command);
        return Promise.resolve(true);
      }
      if (command.op === "join") {
        return Promise.resolve(true);
      }
      return Promise.resolve(packet);
    },
  };
  const store = {
    getItemAsync: (key: string) => Promise.resolve(data.get(key) ?? null),
    setItemAsync: (key: string, value: string) => {
      data.set(key, value);
      return Promise.resolve();
    },
  };
  function open(actor: "alice" | "bob", version = 4) {
    const session: Enrollment = {
      current: { actor, device: devices[actor], fingerprint: "a".repeat(64) },
      room: "room",
      code: "",
      request: (command, group) => {
        if (group) {
          signed.push(group);
          return Promise.resolve({ head: 0, more: false, items: [] });
        }
        if (!("owner" in command)) {
          throw new Error("Missing directory owner");
        }
        const active =
          command.owner === "alice"
            ? [devices.alice]
            : [devices.second, ...(config.revoked ? [] : [devices.bob])];
        return Promise.resolve({
          devices: active.map((device) => ({
            device,
            key: "a".repeat(43),
            fingerprint: "a".repeat(64),
          })),
        });
      },
    };
    return nativeDen(client, session, { ...den, version }, store, () =>
      crypto.randomUUID()
    );
  }
  return { open, calls, signed, config, exportsToDevice, client, store };
}
test("verified native Den roster is bound to the room, membership and active device directory", async () => {
  const { open, calls, config } = setup();
  const alice = await open("alice");
  const bob = await open("bob");
  expect(JSON.parse(await bob.setupCode())).toEqual(other);
  await expect(bob.verify(offer)).rejects.toThrow();
  await expect(
    alice.verify(JSON.stringify({ ...other, version: 3 }))
  ).rejects.toThrow();
  await expect(
    alice.verify(JSON.stringify({ ...other, room: "another" }))
  ).rejects.toThrow();
  await expect(alice.verify([offer, offer].join("\n"))).rejects.toThrow();
  config.revoked = true;
  await expect(alice.verify(offer)).rejects.toThrow("Inactive");
  expect(calls).toEqual(["offer"]);
});
test("linked devices use v2 and replacement preserves old groups only for local reading", async () => {
  const { open, signed, config } = setup();
  const alice = await open("alice");
  await alice.verify(
    [offer, JSON.stringify({ ...other, device: devices.second })].join("\n")
  );
  const owner = await open("alice");
  const first = owner.invitation ?? "";
  const { group } = JSON.parse(first);
  expect(group.format).toBe("asm-den-mls-v2");
  expect(signed[0]).toEqual(group);
  const bob = await open("bob");
  await bob.verify(first);
  const member = await open("bob");
  expect(member.invitation).toBeUndefined();
  await member.currentThread().refresh();
  expect(signed.at(-1)).toEqual(group);
  await expect(member.verify(first)).rejects.toThrow("Reused");
  config.pending = true;
  await expect(owner.verify(offer)).rejects.toThrow("pending");
  config.pending = false;
  await owner.verify(offer);
  await expect(owner.currentThread().refresh()).rejects.toThrow("changed");
  const second = await open("alice");
  expect(second.previous).toEqual([group.id]);
  const count = signed.length;
  expect(await second.history(group.id)).toEqual([]);
  const archived = await second.savedHistory(group.id);
  expect(archived.lines).toEqual([]);
  const active = await second.currentThread().savedHistory();
  expect(active.lines).toEqual([]);
  expect(() => second.savedHistory("foreign")).toThrow();
  expect(signed.length).toBe(count);
  expect(() => second.history("foreign")).toThrow();
  const later = await open("alice", 5);
  expect(later.active).toBe(false);
  expect(() => later.currentThread()).toThrow();
  await expect(later.verify(first)).rejects.toThrow();
});

test("only the selected previous group can be exported without connecting to the relay", async () => {
  const { open, signed, exportsToDevice } = setup();
  const initial = await open("alice");
  await initial.verify(offer);
  const [old] = signed;
  const replacement = await open("alice");
  await replacement.verify(offer);
  const current = await open("alice");
  const recipient = `age1${"a".repeat(58)}`;
  const directory = "content://test/tree";
  const count = signed.length;
  expect(() =>
    current.exportPrevious("unknown", recipient, directory)
  ).toThrow();
  await current.exportPrevious(current.previous[0], recipient, directory);
  expect(exportsToDevice).toEqual([
    { op: "export", group: old, recipient, directory },
  ]);
  expect(signed).toHaveLength(count);
});

test("a revoked Den participant prevents private approval even after verification", async () => {
  const { open, config } = setup();
  const alice = await open("alice");
  await alice.verify(offer);
  const owner = await open("alice");
  config.revoked = true;
  await expect(
    owner.currentThread().deliveryConsent("approve", other.version)
  ).rejects.toThrow("Inactive");
});

test("departed members can read and export earlier Den groups without a request or enrollment", async () => {
  const { open, calls, signed, client, store, exportsToDevice } = setup();
  const owner = await open("alice");
  await owner.verify(offer);
  const first = await open("alice");
  await first.verify(offer);
  const archived = {
    mailbox: client.mailbox,
    existing: () =>
      Promise.resolve({
        actor: "alice",
        device: devices.alice,
        fingerprint: "a".repeat(64),
      }),
  };
  calls.length = 0;
  signed.length = 0;
  const groups = await savedDenGroups(archived, store, "alice", "room");
  expect(groups).toHaveLength(2);
  expect(groups[0].id).not.toBe(groups[1].id);
  expect(groups[0]).not.toHaveProperty("send");
  expect(groups[0]).not.toHaveProperty("refresh");
  await groups[0].savedHistory();
  await groups[1].savedHistory(5);
  await groups[1].exportHistory(`age1${"a".repeat(58)}`, "content://files");
  expect(exportsToDevice[0]).toMatchObject({ group: { id: groups[1].id } });
  expect(await savedDenGroups(archived, store, "bob", "room")).toEqual([]);
  expect(await savedDenGroups(archived, store, "alice", "other")).toEqual([]);
  expect(
    await savedDenGroups(
      { ...archived, existing: () => Promise.resolve(null) },
      store,
      "alice",
      "room"
    )
  ).toEqual([]);
  expect(calls).toEqual(["history", "history", "export"]);
  expect(signed).toEqual([]);
});
