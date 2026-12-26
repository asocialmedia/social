import { Encrypter } from "age-encryption";
import { z } from "zod";

import type { LocalHistory } from "./history";

export function encryptedHistory(
  history: Pick<LocalHistory, "latest">,
  room: string,
  recipient: string
) {
  const writer = new Encrypter();
  writer.addRecipient(recipient.trim());
  const encoder = new TextEncoder();
  let before: number | undefined;
  const source = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const lines = await history.latest(room, before);
      if (lines.length === 0) {
        controller.close();
        return;
      }
      before = lines[0].sequence;
      for (const line of lines.toReversed()) {
        if (line.room !== room) {
          throw new Error("Unexpected history scope");
        }
        const { sequence, sender, id, text } = line;
        controller.enqueue(
          encoder.encode(
            `${JSON.stringify({ format: "asm-private-text-export-v1", sequence, sender, id, text })}\n`
          )
        );
      }
      if (lines.length < 50) {
        controller.close();
      }
    },
  });
  return writer.encrypt(source);
}

const entry = z.strictObject({
  format: z.literal("asm-private-text-export-v1"),
  sequence: z.number().int().positive(),
  sender: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  text: z.string().min(1).max(16_384),
});
export type ArchivedMessage = z.infer<typeof entry>;

// Decryption authenticates the file contents for the recipient. Anyone with
// the public recipient can create a file, so never merge it into live history.
export async function parseHistory(blob: Blob) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(
    await blob.arrayBuffer()
  );
  const rows: ArchivedMessage[] = [];
  let start = 0;
  let previous = Infinity;
  while (start < text.length) {
    const end = text.indexOf("\n", start);
    if (end === -1 || end - start > 110_000 || rows.length >= 100_000) {
      throw new Error("Invalid archive size or framing");
    }
    const row = entry.parse(JSON.parse(text.slice(start, end)));
    if (row.sequence >= previous) {
      throw new Error("Invalid archive order");
    }
    rows.push(row);
    previous = row.sequence;
    start = end + 1;
  }
  if (!rows.length) {
    throw new Error("Empty archive");
  }
  return rows;
}
