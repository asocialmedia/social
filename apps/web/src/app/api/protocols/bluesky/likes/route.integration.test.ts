import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma, redis } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";
import { protocolRequestHeaders } from "@/lib/test-support/protocol-request-headers";

const users = disposableUsers("Bluesky likes tests");
let signedIn = true;
let userId: string;
const writes: unknown[] = [];
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () =>
    Promise.resolve(signedIn ? { user: { id: userId } } : null),
}));
mock.module("@/lib/protocols/oauth", () => ({
  blueskyConnectionPermissions: (saved: string | undefined) => ({
    canLike: Boolean(saved),
    canReply: Boolean(saved),
    connected: Boolean(saved),
  }),
  blueskyOAuthLexClient: (id: string, did: string) => {
    expect(id).toBe(userId);
    expect(did).toBe("did:plc:owner");
    return Promise.resolve({ did });
  },
}));
mock.module("@/lib/protocols/bluesky-like", () => ({
  blueskyLike: (
    _client: unknown,
    did: string,
    uri: string,
    active?: boolean
  ) => {
    expect(did).toBe("did:plc:owner");
    writes.push({ active, uri });
    return Promise.resolve({ liked: active ?? true, likes: 12 });
  },
}));
const { GET, POST } = await import("./route");
const uri = "at://did:plc:source/app.bsky.feed.post/example";
const request = (body: unknown, extra?: HeadersInit) => {
  const headers = protocolRequestHeaders();
  headers.set("content-type", "application/json");
  for (const [key, value] of new Headers(extra)) {
    headers.set(key, value);
  }
  return new Request("http://localhost/api/protocols/bluesky/likes", {
    body: JSON.stringify(body),
    headers,
    method: "POST",
  });
};
beforeEach(async () => {
  signedIn = true;
  userId = await users.create();
  writes.length = 0;
});
afterEach(users.clean);
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});
test("guest and unlinked state cannot create a remote like", async () => {
  signedIn = false;
  const unauthorized = await POST(request({ active: true, uri }));
  expect(unauthorized.status).toBe(401);
  const guest = await GET(
    new Request("http://localhost/api/protocols/bluesky/likes")
  );
  expect(await guest.json()).toEqual({
    canLike: false,
    canReply: false,
    connected: false,
    did: null,
  });
  signedIn = true;
  const unlinked = await POST(request({ active: true, uri }));
  expect(unlinked.status).toBe(409);
  expect(writes).toHaveLength(0);
});
test("linked likes use the authenticated account and reject cross-origin or injected ownership", async () => {
  const peer = await users.create();
  await prisma.orm.public.Accounts.createAll([
    {
      accountId: "did:plc:owner",
      idToken: "encrypted-session",
      providerId: "bluesky",
      userId,
    },
    {
      accountId: "did:plc:other",
      idToken: "unrelated-session",
      providerId: "bluesky",
      userId: peer,
    },
  ]);
  const injectedOwner = await POST(
    request({ active: true, did: "did:plc:other", uri })
  );
  expect(injectedOwner.status).toBe(400);
  const crossOrigin = await POST(
    request({ active: true, uri }, { origin: "https://evil.test" })
  );
  expect(crossOrigin.status).toBe(403);
  const response = await POST(request({ active: true, uri }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ liked: true, likes: 12 });
  expect(writes).toEqual([{ active: true, uri }]);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});
