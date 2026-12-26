import { expect, test } from "bun:test";

import {
  generateIdentity,
  identityToRecipient,
  Decrypter,
} from "age-encryption";

import {
  createArchiveReceiver,
  boundedArchive,
  encryptedChatArchive,
} from "./encrypted-download";

test("only the matching age identity can open an encrypted chat export", async () => {
  const identity = await generateIdentity();
  const recipient = await identityToRecipient(identity);
  const original = globalThis.fetch;
  const bytes = crypto.getRandomValues(new Uint8Array(60_000));
  let requests = 0;
  try {
    globalThis.fetch = Object.assign(
      () => {
        requests += 1;
        return new Response(bytes, {
          headers: { "Content-Type": "application/zip" },
        });
      },
      { preconnect: original.preconnect }
    );
    await expect(
      encryptedChatArchive("/fixture", "age1invalid")
    ).rejects.toThrow();
    expect(requests).toBe(0);
    const archive = await encryptedChatArchive("/fixture", recipient);
    const file = await boundedArchive(archive);
    const ciphertext = new Uint8Array(await file.arrayBuffer());
    const reader = new Decrypter();
    reader.addIdentity(identity);
    expect(await reader.decrypt(ciphertext)).toEqual(bytes);
    const other = new Decrypter();
    other.addIdentity(await generateIdentity());
    await expect(other.decrypt(ciphertext)).rejects.toThrow();
  } finally {
    globalThis.fetch = original;
  }
});
test("the in-memory download cancels oversized files", async () => {
  const stream = new Response("large").body;
  if (!stream) {
    throw new Error("Missing body");
  }
  await expect(boundedArchive(stream, 4)).rejects.toThrow(RangeError);
});

test("a transferred archive opens only in the receiving tab and only after authentication", async () => {
  const { Encrypter } = await import("age-encryption");
  const tab = await createArchiveReceiver();
  const another = await createArchiveReceiver();
  expect(tab.recipient).not.toBe(another.recipient);
  const writer = new Encrypter();
  writer.addRecipient(tab.recipient);
  const data = new Uint8Array(90_000);
  data.set([80, 75, 3, 4]);
  const file = new Blob([new Uint8Array(await writer.encrypt(data))]);
  const archive = await tab.open(file);
  expect(new Uint8Array(await archive.arrayBuffer())).toEqual(data);
  await expect(another.open(file)).rejects.toThrow();
  await expect(tab.open(file.slice(0, -1))).rejects.toThrow();
  const invalid = new Blob([
    new Uint8Array(await writer.encrypt("unexpected")),
  ]);
  await expect(tab.open(invalid)).rejects.toThrow();
});
