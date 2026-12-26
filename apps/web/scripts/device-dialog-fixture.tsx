import { createRoot } from "react-dom/client";

import SecureDevices from "../src/components/messages/secure-devices";

const container = document.createElement("div");
document.body.append(container);
createRoot(container).render(
  <SecureDevices actor="dialog-user" room="continuity" />
);
