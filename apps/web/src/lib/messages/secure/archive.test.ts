import { expect, test } from "bun:test";

import {
  Decrypter,
  generateIdentity,
  identityToRecipient,
} from "age-encryption";

import { encryptedHistory } from "./archive";

test("device history export is encrypted, paged and excludes device material", async () => {
  const rows = Array.from({ length: 103 }, (_, index) => ({
    sequence: index + 1,
    id: String(index),
    sender: "alice",
    room: "demo",
    text: "private\n🌠",
    senderDevice: "hidden device",
    peerFingerprint: "private fingerprint",
  }));
  const pages: number[] = [];
  const history = {
    latest: (room: string, before = Infinity) => {
      pages.push(before);
      return Promise.resolve(
        rows
          .filter((row) => row.sequence < before && row.room === room)
          .slice(-50)
      );
    },
  };
  const identity = await generateIdentity();
  const recipient = await identityToRecipient(identity);
  const ciphertext = new Uint8Array(
    await new Response(
      await encryptedHistory(history, "demo", recipient)
    ).arrayBuffer()
  );
  expect(pages).toEqual([Infinity, 54, 4]);
  expect(new TextDecoder().decode(ciphertext)).not.toContain("private");
  const reader = new Decrypter();
  reader.addIdentity(identity);
  const plaintext = new TextDecoder().decode(await reader.decrypt(ciphertext));
  const lines = plaintext
    .trimEnd()
    .split("\n")
    .map((value) => JSON.parse(value));
  expect(lines).toHaveLength(rows.length);
  expect(lines[0]).toEqual({
    format: "asm-private-text-export-v1",
    id: "102",
    sender: "alice",
    sequence: 103,
    text: "private\n🌠",
  });
  expect(lines.at(-1).sequence).toBe(1);
  expect(plaintext).not.toContain("hidden device");
  expect(plaintext).not.toContain("private fingerprint");
  const other = new Decrypter();
  other.addIdentity(await generateIdentity());
  await expect(other.decrypt(ciphertext)).rejects.toThrow();
  ciphertext[ciphertext.length - 1] += 1;
  await expect(reader.decrypt(ciphertext)).rejects.toThrow();
});
