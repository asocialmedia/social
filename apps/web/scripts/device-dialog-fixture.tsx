import { createRoot } from "react-dom/client";

import SecureDevices from "../src/components/messages/secure-devices";

const other = location.hash === "#peer";
const container = document.createElement("div");
document.body.append(container);
createRoot(container).render(
  <SecureDevices
    actor={other ? "dialog-peer" : "dialog-user"}
    peer={other ? "dialog-user" : "dialog-peer"}
    room="dialog-room"
  />
);
