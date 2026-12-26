import { test, expect } from "bun:test";

import { legacyChat } from "@asm/config/legacy-chat-fixture";

import {
  decryptMessage,
  decryptWithMasterKey,
  deriveMasterKey,
  hashAccountSecret,
  importPrivateKeyJwk,
  importPublicKeyJwk,
  unwrapRootKey,
} from "./crypto";

test("recovers the pre-migration identity, unwraps the room and reads the original ciphertext", async () => {
  const { backup, wrapped, publicJwk, row } = legacyChat;
  const hash = await hashAccountSecret("synthetic-legacy-secret");
  const master = await deriveMasterKey(hash, new Uint8Array(16).fill(7));
  const privateJwk = JSON.parse(await decryptWithMasterKey(master, backup));
  const reader = importPrivateKeyJwk(privateJwk);
  const sender = importPublicKeyJwk(publicJwk);
  const root = await unwrapRootKey(reader, sender, "legacy-room", wrapped);
  expect(
    await decryptMessage(root, "legacy-sender", "legacy-room", row)
  ).toEqual({ type: "text", content: "Old transcript 🌻" });
});
