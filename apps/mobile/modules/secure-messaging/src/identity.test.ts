import { expect, test } from "bun:test";

import { nativeIdentities } from "./identity";
import type { Client } from "./identity";

function fixture() {
  const store = new Map<string, string>();
  let count = 0;
  const seen: Uint8Array[] = [];
  const fingerprints = new Map<string, string>();
  const client: Client = {
    identity: (id, key) => {
      seen.push(key);
      count += 1;
      const value = fingerprints.get(id) ?? "ab".repeat(32);
      fingerprints.set(id, value);
      return Promise.resolve(value);
    },
    prekey: (_id, key) => {
      seen.push(key);
      return Promise.resolve(Uint8Array.of(key[0]));
    },
    mailbox: (_device, key, _expected, _room, command) => {
      seen.push(key);
      return Promise.resolve(command);
    },
  };
  const storage = {
    deleteItemAsync: (key: string) => {
      store.delete(key);
      return Promise.resolve();
    },
    getItemAsync: (key: string) => Promise.resolve(store.get(key) ?? null),
    setItemAsync: (key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve();
    },
  };
  const open = () =>
    nativeIdentities(storage, client, {
      randomUUID: () => crypto.randomUUID(),
      getRandomBytesAsync: (size) =>
        Promise.resolve(new Uint8Array(size).fill(97)),
    });
  return { open, store, seen, client, fingerprints, count: () => count };
}
test("one Android device per account survives reload without exposing the store key", async () => {
  const state = fixture();
  const first = state.open();
  const [one, two] = await Promise.all([first.open("a"), first.open("a")]);
  expect(one).toEqual(two);
  expect(state.count()).toBe(1);
  expect(one).not.toHaveProperty("secret");
  expect(await state.open().open("a")).toEqual(one);
  const other = await first.open("b");
  expect(other.device).not.toEqual(one.device);
  expect(await first.prekey(one)).toEqual(Uint8Array.of(97));
  expect(await first.mailbox(one, "dm", { op: "read" })).toEqual({
    op: "read",
  });
  expect(state.seen.every((bytes) => bytes.every((byte) => byte === 0))).toBe(
    true
  );
  state.store.set(
    "asm.private.v1.a",
    state.store.get("asm.private.v1.b") ?? ""
  );
  await expect(first.prekey(one)).rejects.toThrow();
  await expect(first.open("a")).rejects.toThrow();
});
test("failed setup resumes the reserved device and never overwrites a pinned identity", async () => {
  const state = fixture();
  const client = state.open();
  const original = state.client.identity;
  state.client.identity = () => Promise.reject(new Error("Interrupted"));
  await expect(client.open("a")).rejects.toThrow();
  const reserved = JSON.parse(state.store.get("asm.private.v1.a") ?? "{}");
  expect(reserved.fingerprint).toBeNull();
  state.client.identity = original;
  const id = await client.open("a");
  expect(id.device).toBe(reserved.device);
  const before = state.store.get("asm.private.v1.a");
  state.fingerprints.set(id.device, "cc".repeat(32));
  await expect(client.open("a")).rejects.toThrow();
  expect(state.store.get("asm.private.v1.a")).toBe(before);
  expect(state.seen.every((bytes) => bytes.every((byte) => byte === 0))).toBe(
    true
  );
});

test("confirmed removal waits for initial enrollment and leaves the other account usable", async () => {
  const fixtureState = fixture();
  const client = fixtureState.open();
  const peer = await client.open("second");
  const cleared: string[] = [];
  fixtureState.client.forget = (id, key, expected) => {
    cleared.push(id);
    fixtureState.seen.push(key);
    expect(fixtureState.fingerprints.get(id)).toBe(expected);
    return Promise.resolve();
  };
  const first = client.open("first");
  await client.forget("first");
  const original = await first;
  expect(cleared).toEqual([original.device]);
  expect(fixtureState.store.has("asm.private.v1.first")).toBe(false);
  await expect(client.open("first")).rejects.toThrow();
  await expect(client.prekey(original)).rejects.toThrow();
  expect(await client.open("second")).toEqual(peer);
  expect(await fixtureState.open().open("second")).toEqual(peer);
  expect(
    fixtureState.seen.every((bytes) => bytes.every((byte) => byte === 0))
  ).toBe(true);
});
test("unavailable native cleanup still drops the local key without opening a new device", async () => {
  const state = fixture();
  const client = state.open();
  await client.forget("missing");
  expect(state.count()).toBe(0);
  const original = await client.open("first");
  state.client.forget = () => Promise.reject(new Error("Unavailable"));
  await expect(client.forget("first")).rejects.toThrow();
  expect(state.store.has("asm.private.v1.first")).toBe(false);
  await expect(state.open().prekey(original)).rejects.toThrow();
});

test("reading a saved identity never creates or enrolls a device", async () => {
  const state = fixture();
  const client = state.open();
  expect(await client.existing("a")).toBeNull();
  expect(state.store.size).toBe(0);
  const identity = await client.open("a");
  expect(await client.existing("a")).toEqual(identity);
  expect(state.count()).toBe(1);
  await client.forget("a");
  expect(await client.existing("a")).toBeNull();
});
