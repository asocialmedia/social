import { benchmarkChatClient } from "@asm/config/chat-client-latency";

import { fetchMessages, sendEncryptedMessage } from "@/lib/messages/client";
import { decryptMessage } from "@/lib/messages/crypto";
import { fetchChatLifecycle } from "@/lib/messages/lifecycle-client";

export async function run(id: string, sender: string) {
  const key = crypto.getRandomValues(new Uint8Array(32));
  const snapshot = await fetchChatLifecycle(id);
  if (snapshot.activeSession || !Number.isInteger(snapshot.retentionVersion)) {
    throw new Error("Expected ordinary chat settings");
  }
  return benchmarkChatClient(
    "Web (Chrome)",
    (index, payload, useSnapshot) =>
      sendEncryptedMessage(
        id,
        key,
        sender,
        index,
        payload,
        crypto.randomUUID(),
        useSnapshot ? snapshot.retentionVersion : undefined
      ),
    () => fetchMessages(id),
    (row) => decryptMessage(key, sender, id, row)
  );
}
