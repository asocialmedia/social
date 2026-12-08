import { randomBytes } from "node:crypto";

import { protocolGuest } from "@/lib/protocols/guest";

export function protocolRequestHeaders() {
  process.env.PROTOCOLS_GUEST_SECRET ??=
    "disposable-protocol-integration-guest-secret";
  const headers = new Headers({
    "cf-connecting-ip": `2001:db8:${randomBytes(12).toString("hex").match(/.{4}/gu)?.join(":")}`,
  });
  const guest = protocolGuest(new Request("http://localhost"));
  if (!guest.cookie) {
    throw new Error("Expected a protocol guest cookie");
  }
  headers.set("cookie", guest.cookie.split(";")[0]);
  return headers;
}
