import { expect, mock, test } from "bun:test";

import {
  exportPrivateKeyJwk,
  generateIdentityKeyPair,
  publicKeyJwkToBase64,
} from "./crypto";

const cryptoModule = await import("./crypto");
let stored: JsonWebKey | null = null;
let generation = 10;
let resetDuringVerification = false;
let publicKey = "";
const persist = mock((_id: string, value: JsonWebKey) => {
  stored = value;
  return Promise.resolve();
});
mock.module("./crypto", () => ({
  ...cryptoModule,
  getStoredPrivateKey: () => Promise.resolve(stored),
  setStoredPrivateKey: persist,
}));
mock.module("./client", () => ({
  fetchIdentity: () => {
    const recoveryGeneration = generation;
    if (resetDuringVerification) {
      generation += 1;
    }
    return Promise.resolve({ identity: { publicKey }, recoveryGeneration });
  },
}));

const { createLocalBackup, restoreLocalBackup } =
  await import("./portable-identity");

test("a concurrent identity reset aborts restore before writing browser storage", async () => {
  const key = await generateIdentityKeyPair();
  stored = await exportPrivateKeyJwk(key.privateKey);
  publicKey = publicKeyJwkToBase64(stored);
  const { encrypted, secret } = await createLocalBackup("owner");
  const file = new File([new Uint8Array(encrypted)], "message-identity.age");
  stored = null;
  resetDuringVerification = true;
  await expect(restoreLocalBackup("owner", file, secret)).rejects.toThrow(
    "identity changed"
  );
  expect(persist).not.toHaveBeenCalled();
  resetDuringVerification = false;
  await expect(
    restoreLocalBackup("someone-else", file, secret)
  ).rejects.toThrow();
  expect(persist).not.toHaveBeenCalled();
  await restoreLocalBackup("owner", file, secret);
  expect(persist).toHaveBeenCalledTimes(1);
  expect(persist).toHaveBeenCalledWith(
    "owner",
    await exportPrivateKeyJwk(key.privateKey)
  );
});
