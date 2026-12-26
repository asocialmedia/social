import "fake-indexeddb/auto";
import { expect, test } from "bun:test";

import { forgetAccountMessages } from "./forget";
import { belongsToDevice, keepVerification } from "./session-storage";

async function fixture(name: string, table: string, keys: IDBValidKey[]) {
  const ready = Promise.withResolvers<IDBDatabase>();
  const open = indexedDB.open(name, 1);
  open.addEventListener("upgradeneeded", () => {
    const store = open.result.createObjectStore(table);
    for (const key of keys) {
      store.put("opaque", key);
    }
  });
  open.addEventListener("success", () => ready.resolve(open.result));
  open.addEventListener("error", () => ready.reject(open.error));
  const db = await ready.promise;
  return () => {
    const done = Promise.withResolvers<IDBValidKey[]>();
    const request = db.transaction(table).objectStore(table).getAllKeys();
    request.addEventListener("success", () => done.resolve(request.result));
    request.addEventListener("error", () => done.reject(request.error));
    db.close();
    return done.promise;
  };
}

const batch = (actor: string) => JSON.stringify([actor, "device", "room"]);
const rows = (actor: string) => [
  [actor, "device", 0, "pin"],
  [actor, "device", "room", 1],
  [actor, "second", "room", 2],
];
test("account removal preserves neighboring identities, outboxes and histories and skips uninitialized stores", async () => {
  expect(await forgetAccountMessages("a")).toBe(true);
  const users = ["a", "aa"];
  const [legacy, devices, history, pending, transfers] = await Promise.all([
    fixture("asm-messages", "identity-keys", [
      ...users,
      ["a", "verifier"],
      ["aa", "verifier"],
    ]),
    fixture("asm-secure-devices-v1", "devices", users),
    fixture("asm-secure-local-history-v1", "lines", users.flatMap(rows)),
    fixture("asm-secure-delivery-v1", "pending", users.map(batch)),
    fixture("asm-transfer-keys", "archive-receivers", users),
  ]);
  expect(await forgetAccountMessages("a")).toBe(true);
  expect(await forgetAccountMessages("a")).toBe(true);
  expect(await legacy()).toEqual(["aa", ["aa", "verifier"]]);
  expect(await devices()).toEqual(["aa"]);
  expect(await history()).toEqual(rows("aa"));
  expect(await pending()).toEqual([batch("aa")]);
  expect(await transfers()).toEqual(["aa"]);
});

test("only exact legacy device records qualify for migration", () => {
  const direct = JSON.stringify([
    "asm-direct-pin-v1",
    "a",
    "phone",
    "room",
    "peer",
  ]);
  const den = JSON.stringify(["asm-den-v1", "a", "phone", "room", 2]);
  for (const name of [direct, den, `${den}:${crypto.randomUUID()}`]) {
    expect(belongsToDevice(name, "a", "phone")).toBe(true);
    expect(belongsToDevice(name, "aa", "phone")).toBe(false);
    expect(belongsToDevice(name, "a", "desktop")).toBe(false);
    expect(belongsToDevice(`${name}:draft`, "a", "phone")).toBe(false);
  }
});

test("account verification persists through logout without carrying over unscoped trust", () => {
  const name = 'asm:verify:v2:["a","b"]';
  const value = "01234567-89abcdef-01234567-89abcdef";
  expect(keepVerification(name, value)).toBe(true);
  expect(keepVerification(name, "")).toBe(true);
  expect(keepVerification(name, value, "a")).toBe(false);
  expect(keepVerification(name, value, "aa")).toBe(true);
  expect(keepVerification(name, "other")).toBe(false);
  expect(keepVerification("asm:verify:b", value)).toBe(false);
});
