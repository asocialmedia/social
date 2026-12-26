import { Encrypter } from "age-encryption";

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
