import {
  fetchCommunityChatMessages,
  sendCommunityChatMessage,
} from "./community-chat-api";

const [apiBase, slug, roomId, clientId, expected] = Bun.argv.slice(2);
if (
  !apiBase ||
  !slug ||
  !roomId ||
  !clientId ||
  !expected ||
  new URL(apiBase).hostname !== "127.0.0.1"
) {
  throw new Error("Expected a loopback community fixture");
}
const options = { apiBase };
const start = performance.now();
const { message } = await sendCommunityChatMessage(
  slug,
  roomId,
  { clientId, content: clientId },
  options
);
const sendMs = performance.now() - start;
if (
  message.payload?.type !== "text" ||
  message.payload.content !== clientId ||
  !message.id
) {
  throw new Error("Invalid native acknowledgement");
}
const readStart = performance.now();
const page = await fetchCommunityChatMessages(
  slug,
  roomId,
  { limit: 50 },
  options
);
const readMs = performance.now() - readStart;
if (
  page.room.id !== roomId ||
  !page.messages.some((item) => item.id === expected) ||
  page.messages.at(-1)?.id !== message.id
) {
  throw new Error("Missing community rows");
}
console.log(
  JSON.stringify({
    sendMs,
    readMs,
    id: message.id,
    count: page.messages.length,
  })
);
