import { beforeEach, expect, mock, test } from "bun:test";

let session: { user: { id: string; emailVerified: boolean } } | null;
let failure: Error | undefined;
const write = mock(() => {
  if (failure) {
    throw failure;
  }
  return { favourited: false };
});

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => session,
}));
mock.module("@/lib/protocols/source-adapters", () => ({
  mastodonSource: { write },
}));
mock.module("@/lib/protocols/budget", () => ({
  consumeProtocolBudget: () => Promise.resolve(),
  ProtocolBudgetError: class extends Error {},
}));
mock.module("@/lib/otel", () => ({ getWebLogger: () => null }));
const { ProtocolGatewayError } = await import("@/lib/protocols/gateway");
const { POST } = await import("./route");

const inspect = () =>
  POST(
    new Request("http://localhost/api/protocols/mastodon/write", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "inspect",
        uri: "https://mastodon.social/users/team/statuses/123",
      }),
    })
  );

beforeEach(() => {
  session = { user: { id: "reader", emailVerified: true } };
  failure = undefined;
  write.mockClear();
});

test("only guests need an ASM login, and unverified accounts cannot write", async () => {
  session = null;
  const guest = await inspect();
  expect(guest.status).toBe(401);
  session = { user: { id: "reader", emailVerified: false } };
  const unverified = await inspect();
  expect(unverified.status).toBe(403);
  expect(write).not.toHaveBeenCalled();
});

test("a missing or expired Mastodon link needs connection settings", async () => {
  failure = new ProtocolGatewayError(409, "connect_mastodon");
  const unlinked = await inspect();
  expect(unlinked.status).toBe(409);
  failure = new ProtocolGatewayError(401, "mastodon_request_failed");
  const expired = await inspect();
  expect(expired.status).toBe(409);
});

test("blocked accounts stay forbidden without a login or connection prompt", async () => {
  failure = new ProtocolGatewayError(403, "author_blocked");
  const blocked = await inspect();
  expect(blocked.status).toBe(403);
});
