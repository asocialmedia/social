import { createRoot } from "react-dom/client";

import { ReceiveChatArchive } from "../src/components/messages/receive-chat-archive";
import SecureDevices from "../src/components/messages/secure-devices";

const other = location.hash === "#peer";
const actor = location.hash.slice(1);
const thread = location.search === "?thread";
const members = thread
  ? ["test-owner", "test-one"]
  : ["test-owner", "test-one", "test-two"];
const container = document.createElement("div");
document.body.append(container);
const root = createRoot(container);
if (actor === "transfer") {
  root.render(<ReceiveChatArchive userId="dialog-user" />);
} else {
  root.render(
    members.includes(actor) ? (
      <SecureDevices
        actor={actor}
        departed={location.search === "?departed"}
        room={thread ? `thread_${"a".repeat(48)}` : "dialog-den"}
        den={{
          members,
          version: location.search === "?updated" ? 2 : 1,
          owner: "test-owner",
        }}
      />
    ) : (
      <SecureDevices
        actor={other ? "dialog-peer" : "dialog-user"}
        peer={other ? "dialog-user" : "dialog-peer"}
        room="dialog-room"
      />
    )
  );
}
