import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";

import { closePrisma, prisma, redis } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

mock.module("server-only", () => ({}));
const users = disposableUsers("Mastodon OAuth");
const instance = `oauth-${crypto.randomUUID()}.social`;
const fakeToken = crypto.randomUUID();
const fakeSecret = crypto.randomUUID();
const actor = "https://another.social/users/alice";
const uri = `${actor}/statuses/123`;
const account = { id: "98", uri: actor };
const status = {
  id: "678",
  uri,
  account,
  visibility: "public",
  favourited: false,
  reblogged: false,
  reblog: null,
};
let owner: string;
let peer: string;
let scope = "";
let registrations = 0;
let challenge = "";
let redirect = "";
let mismatch = false;
let requestId = "";
let revoked = false;
const { signal } = new AbortController();
const paths: string[] = [];
mock.module("./mastodon-service", () => ({
  readMastodonResource: () => ({
    post: { id: uri, url: "https://another.social/@alice/123" },
    author: { id: actor, url: "https://another.social/@alice" },
  }),
}));
mock.module("./mastodon-http", () => ({
  mastodonRequest: (
    host: string,
    path: string,
    _signal: AbortSignal,
    options: {
      form?: Record<string, string>;
      token?: string;
      idempotencyKey?: string;
    }
  ) => {
    expect(host).toBe(instance);
    paths.push(path);
    const { form } = options;
    if (path === "/api/v1/apps") {
      registrations += 1;
      scope = form?.scopes ?? "";
      redirect = form?.redirect_uris ?? "";
      return { client_id: "client-id", client_secret: fakeSecret };
    }
    if (path === "/oauth/token") {
      expect(form?.redirect_uri).toBe(redirect);
      expect(form?.client_secret === fakeSecret).toBe(true);
      expect(
        createHash("sha256")
          .update(form?.code_verifier ?? "")
          .digest("base64url")
      ).toBe(challenge);
      return { access_token: fakeToken, scope, token_type: "Bearer" };
    }
    if (path === "/oauth/revoke") {
      revoked = form?.token === fakeToken;
      return Promise.resolve({});
    }
    expect(options.token === fakeToken).toBe(true);
    if (path === "/api/v1/accounts/verify_credentials") {
      return { username: "reader", id: "333" };
    }
    if (path.startsWith("/api/v2/search?")) {
      return {
        accounts: [account],
        statuses: [mismatch ? { ...status, uri: `${uri}9` } : status],
      };
    }
    if (path === "/api/v1/accounts/relationships?id%5B%5D=98") {
      return [{ id: "98", following: false, requested: false }];
    }
    if (path === "/api/v1/accounts/98/follow") {
      return { id: "98", following: true, requested: false };
    }
    if (path === "/api/v1/statuses/678/favourite") {
      return { ...status, favourited: true };
    }
    if (path === "/api/v1/statuses/678/reblog") {
      return { reblog: { ...status, reblogged: true } };
    }
    if (path === "/api/v1/statuses") {
      expect(form).toEqual({
        in_reply_to_id: "678",
        visibility: "public",
        status: "A reply",
      });
      requestId = options.idempotencyKey ?? "";
      return { id: "432", in_reply_to_id: "678" };
    }
    throw new Error("Unexpected path");
  },
}));
const oauth = await import("./mastodon-oauth");
const { writeMastodon } = await import("./mastodon-write");
beforeAll(async () => {
  [owner, peer] = await Promise.all([users.create(), users.create()]);
});
afterAll(async () => {
  await users.clean();
  if (redirect) {
    await redis.del(`asm:mastodon:oauth:v1:app:${redirect}`);
  }
  redis.disconnect();
  await closePrisma();
});

const verifier = crypto.randomUUID() + crypto.randomUUID();
const native = {
  challenge: createHash("sha256").update(verifier).digest("hex"),
  state: crypto.randomUUID(),
};
async function start(userId: string, app = false) {
  const { url } = await oauth.startMastodonOAuth(
    userId,
    instance,
    signal,
    app ? native : undefined
  );
  const ticket = new URL(url).searchParams.get("ticket") ?? "";
  const launch = await oauth.launchMastodonOAuth(ticket);
  await expect(oauth.launchMastodonOAuth(ticket)).rejects.toThrow("expired");
  const authorization = new URL(launch.url);
  expect(authorization.hostname).toBe(instance);
  expect(authorization.searchParams.get("code_challenge_method")).toBe("S256");
  expect(authorization.searchParams.get("redirect_uri")).toBe(redirect);
  challenge = authorization.searchParams.get("code_challenge") ?? "";
  const params = new URLSearchParams({
    instance,
    state: launch.state,
    code: "test-code",
  });
  return { params, state: launch.state };
}

test("wrong viewer, browser nonce and issuer cannot link an account", async () => {
  paths.length = 0;
  const first = await start(owner);
  await expect(
    oauth.finishMastodonOAuth(first.params, "wrong", owner, signal)
  ).rejects.toThrow("browser");
  expect(
    await oauth.finishMastodonOAuth(first.params, first.state, peer, signal)
  ).toContain("mastodon=error");
  const other = await start(owner);
  other.params.set("instance", "different.org");
  expect(
    await oauth.finishMastodonOAuth(other.params, other.state, owner, signal)
  ).toContain("mastodon=error");
  expect(paths).not.toContain("/oauth/token");
});

test("a browser callback stores encrypted credentials and cannot link the same identity to another user", async () => {
  const { params, state } = await start(owner);
  expect(
    await oauth.finishMastodonOAuth(params, state, owner, signal)
  ).toContain("mastodon=connected");
  await expect(
    oauth.finishMastodonOAuth(params, state, owner, signal)
  ).rejects.toThrow("expired");
  expect(await oauth.readMastodonConnection(owner)).toEqual({
    connected: true,
    handle: `reader@${instance}`,
  });
  expect(registrations).toBe(1);
  const row = await prisma.orm.public.Accounts.first({
    userId: owner,
    providerId: "mastodon",
  });
  expect(row?.accountId).toBe(`${instance}:333`);
  expect(row?.idToken?.includes(fakeToken)).toBe(false);
  const other = await start(peer);
  expect(
    await oauth.finishMastodonOAuth(other.params, other.state, peer, signal)
  ).toContain("mastodon=error");
  expect(await oauth.mastodonSession(peer)).toBeNull();
  await oauth.unlinkMastodon(owner, signal);
});

test("writes resolve IDs at home, verify the canonical URI and bind public replies to an idempotency key", async () => {
  const { params, state } = await start(owner);
  await oauth.finishMastodonOAuth(params, state, owner, signal);
  revoked = false;
  expect(
    await writeMastodon(owner, { action: "inspect", uri }, signal)
  ).toEqual({ favourited: false, boosted: false, following: false });
  expect(
    await writeMastodon(owner, { action: "boost", uri, active: true }, signal)
  ).toMatchObject({ boosted: true });
  expect(
    await writeMastodon(
      owner,
      { action: "favourite", uri, active: true },
      signal
    )
  ).toMatchObject({ favourited: true });
  expect(
    await writeMastodon(
      owner,
      { action: "follow", actor, active: true },
      signal
    )
  ).toMatchObject({ following: true });
  const key = crypto.randomUUID();
  expect(
    await writeMastodon(
      owner,
      { action: "reply", uri, text: "A reply", requestId: key },
      signal
    )
  ).toMatchObject({ replied: true });
  expect(requestId).toBe(key);
  mismatch = true;
  await expect(
    writeMastodon(owner, { action: "boost", uri, active: true }, signal)
  ).rejects.toThrow("mismatch");
  mismatch = false;
  expect(paths.filter((path) => path.endsWith("/reblog"))).toHaveLength(1);
  expect(await oauth.unlinkMastodon(owner, signal)).toMatchObject({
    connected: false,
  });
  expect(revoked).toBe(true);
  await expect(
    writeMastodon(owner, { action: "inspect", uri }, signal)
  ).rejects.toThrow("connect_mastodon");
});

test("native flow requires the app verifier and authenticated owner and cannot be replayed", async () => {
  const handoff = async () => {
    const { params, state } = await start(owner, true);
    const target = new URL(
      await oauth.finishMastodonOAuth(params, state, undefined, signal)
    );
    expect(target.protocol).toBe("asocialmedia:");
    expect(target.searchParams.get("state")).toBe(native.state);
    expect(target.href.includes(fakeToken)).toBe(false);
    return target.searchParams.get("code") ?? "";
  };
  await expect(
    oauth.finishNativeMastodon(peer, await handoff(), verifier)
  ).rejects.toThrow("wrong_session");
  await expect(
    oauth.finishNativeMastodon(owner, await handoff(), `${verifier}x`)
  ).rejects.toThrow("wrong_session");
  const code = await handoff();
  expect(await oauth.mastodonSession(owner)).toBeNull();
  expect(await oauth.finishNativeMastodon(owner, code, verifier)).toMatchObject(
    { connected: true }
  );
  await expect(
    oauth.finishNativeMastodon(owner, code, verifier)
  ).rejects.toThrow("expired");
  await oauth.unlinkMastodon(owner, signal);
});
