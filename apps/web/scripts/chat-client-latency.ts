import { benchmarkChatClient } from "@asm/config/chat-client-latency";

import { fetchMessages, sendEncryptedMessage } from "@/lib/messages/client";
import { decryptMessage } from "@/lib/messages/crypto";

export function run(id: string, sender: string) {
  const key = crypto.getRandomValues(new Uint8Array(32));
  return benchmarkChatClient(
    "Web (Chrome)",
    (index, payload) => sendEncryptedMessage(id, key, sender, index, payload),
    () => fetchMessages(id),
    (row) => decryptMessage(key, sender, id, row)
  );
}
