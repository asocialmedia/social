import { expect, test } from "bun:test";

import { legacyChat } from "@asm/config/legacy-chat-fixture";

import {
  decryptMessage,
  decryptWithMasterKey,
  deriveMasterKey,
  hashAccountSecret,
  importPrivateKeyJwk,
  importPublicKeyJwk,
  publicKeyJwkToBase64,
  unwrapRootKey,
} from "./crypto";
import { sealIdentity, openIdentity } from "./portable-identity";

test("a portable backup unlocks the historical room only for the matching user and current identity", async () => {
  const { backup, publicJwk, wrapped, row } = legacyChat;
  const master = await deriveMasterKey(
    await hashAccountSecret("synthetic-legacy-secret"),
    new Uint8Array(16).fill(7)
  );
  const key: JsonWebKey = JSON.parse(
    await decryptWithMasterKey(master, backup)
  );
  const expected = publicKeyJwkToBase64(key);
  const { secret, encrypted } = await sealIdentity("fixture", expected, key);
  const restored = await openIdentity("fixture", expected, encrypted, secret);
  const root = await unwrapRootKey(
    await importPrivateKeyJwk(restored),
    await importPublicKeyJwk(publicJwk),
    "legacy-room",
    wrapped
  );
  expect(
    await decryptMessage(root, "legacy-sender", "legacy-room", row)
  ).toMatchObject({ content: "Old transcript 🌻" });
  await expect(
    openIdentity("another", expected, encrypted, secret)
  ).rejects.toThrow();
  await expect(
    openIdentity("fixture", publicKeyJwkToBase64(publicJwk), encrypted, secret)
  ).rejects.toThrow();
  await expect(
    openIdentity("fixture", expected, encrypted.slice(0, -1), secret)
  ).rejects.toThrow();
  const other = await sealIdentity("fixture", expected, key);
  await expect(
    openIdentity("fixture", expected, encrypted, other.secret)
  ).rejects.toThrow();
  await expect(
    openIdentity("fixture", expected, new Uint8Array(16_385), secret)
  ).rejects.toThrow();
});
