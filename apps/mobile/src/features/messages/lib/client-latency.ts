import { benchmarkChatClient } from "@asm/config/chat-client-latency";

import {
  fetchConversationDetail,
  fetchMessages,
  sendEncryptedMessage,
} from "./client";
import { decryptMessage, generateRootKey } from "./crypto";
import { nativeLifecycle } from "./lifecycle-client";

const [apiBase, id, sender] = Bun.argv.slice(2);
if (!apiBase || !id || !sender || new URL(apiBase).hostname !== "127.0.0.1") {
  throw new Error("Expected a local benchmark fixture");
}
const options = { apiBase, baseFetch: fetch };
const key = generateRootKey();
const snapshot = await nativeLifecycle(id, options);
if (snapshot.activeSession || !Number.isInteger(snapshot.retentionVersion)) {
  throw new Error("Expected ordinary chat settings");
}
await benchmarkChatClient(
  "Native (Bun)",
  async (index, payload, useSnapshot) => {
    // The native composer refreshes conversation details even with a warm key.
    const detail = await fetchConversationDetail(id, options);
    if (detail.conversation.id !== id) {
      throw new Error("Unexpected conversation");
    }
    return sendEncryptedMessage(
      id,
      key,
      sender,
      index,
      payload,
      options,
      crypto.randomUUID(),
      useSnapshot ? snapshot.retentionVersion : undefined
    );
  },
  () => fetchMessages(id, undefined, options),
  (row) => decryptMessage(key, sender, id, row)
);
