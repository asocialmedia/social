import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { closePrisma, redis } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import { externalFeedbackKey } from "@asm/protocols/discovery";

import { protocolGuest } from "@/lib/protocols/guest";
import { disposableUsers } from "@/lib/test-support/disposable-users";
import { protocolRequestHeaders } from "@/lib/test-support/protocol-request-headers";

const users = disposableUsers("Bluesky search and feedback tests");
const seenKeys = new Set<string>();
let reader: string;
let viewer: string | null;
const searchSource = mock(
  (_query: string, _signal: AbortSignal, _requestId: string, _kind: string) =>
    Promise.resolve({ posts: [], profiles: [], unavailable: [] })
);
const hashtagSource = mock((_kind: string, _query: URLSearchParams) =>
  Promise.resolve({ cursor: "next-source-page", items: [] as ExternalPost[] })
);

mock.module("@/lib/protocols/service", () => ({
  readBlueskyProfileResource: hashtagSource,
  readBlueskySearch: searchSource,
}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));

const { GET: search } = await import("./search/route");
const { GET: hashtag } = await import("./hashtag/route");
const {
  GET: preferences,
  POST: mute,
  DELETE: undo,
} = await import("./feedback/route");

beforeEach(async () => {
  reader = await users.create();
  viewer = null;
  searchSource.mockClear();
  hashtagSource.mockClear();
});
afterEach(async () => {
  await redis.del(feedbackKey(), ...seenKeys);
  seenKeys.clear();
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function guestRequest(path: string) {
  const request = new Request(
    `http://localhost/api/protocols/bluesky/${path}`,
    { headers: protocolRequestHeaders() }
  );
  const guest = protocolGuest(request, Date.now(), {
    cookieName: "asm_search_guest",
    path: "/api",
    secret:
      process.env.PROTOCOLS_GUEST_SECRET ??
      process.env.PROTOCOLS_INTERNAL_TOKEN ??
      process.env.BETTER_AUTH_SECRET,
  });
  if (!guest.cookie) {
    throw new Error("Expected the configured guest admission cookie");
  }
  request.headers.set(
    "cookie",
    `${request.headers.get("cookie")}; ${guest.cookie.split(";")[0]}`
  );
  const burst = `ratelimit:search:{${guest.identity}}:burst`;
  seenKeys.add(burst);
  seenKeys.add(`ratelimit:search:{${guest.identity}}:minute`);
  return { burst, request };
}

test("public search validates before forwarding a normalized query with cancellation", async () => {
  const invalid = await Promise.all(
    ["", "x", "x".repeat(81)].map((query) =>
      search(guestRequest(`search?q=${query}`).request)
    )
  );
  expect(invalid.map(({ status }) => status)).toEqual([400, 400, 400]);
  expect(searchSource).not.toHaveBeenCalled();
  const { request, burst } = guestRequest("search?q=%20astronomy%20");
  const response = await search(request);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(searchSource).toHaveBeenCalledWith(
    "astronomy",
    request.signal,
    expect.any(String),
    "all"
  );
  expect(await response.json()).toEqual({
    posts: [],
    profiles: [],
    unavailable: [],
  });
  expect(await redis.zcard(burst)).toBe(1);
});

test("hashtag lookup normalizes the source filter and preserves the private continuation", async () => {
  const invalid = await hashtag(guestRequest("hashtag?tag=bad%2Fpath").request);
  expect(invalid.status).toBe(400);
  expect(hashtagSource).not.toHaveBeenCalled();
  const { burst, request } = guestRequest(
    "hashtag?tag=OnePiece&cursor=page-two"
  );
  const response = await hashtag(request);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({
    cursor: "next-source-page",
    items: [],
  });
  const [call] = hashtagSource.mock.calls;
  expect(call?.[0]).toBe("hashtag");
  expect(call?.[1].get("tag")).toBe("onepiece");
  expect(call?.[1].get("cursor")).toBe("page-two");
  expect(await redis.zcard(burst)).toBe(1);
});

test("both discovery routes honor the same guest Redis burst quota before upstream reads", async () => {
  const { request, burst } = guestRequest("search?q=astronomy");
  const now = Date.now();
  await redis.zadd(
    burst,
    ...Array.from({ length: 24 }, (_, index) => [now, `seed-${index}`]).flat()
  );
  const tagRequest = new Request(
    "http://localhost/api/protocols/bluesky/hashtag?tag=onepiece",
    {
      headers: request.headers,
    }
  );
  const denied = await Promise.all([search(request), hashtag(tagRequest)]);
  expect(denied.map(({ status }) => status)).toEqual([429, 429]);
  expect(searchSource).not.toHaveBeenCalled();
  expect(hashtagSource).not.toHaveBeenCalled();
});

const feedback = {
  authorId: "did:plc:alice",
  postId: "at://did:plc:alice/app.bsky.feed.post/abc",
  scope: "post" as const,
};
const feedbackKey = () => `protocols:feedback:bluesky:${reader}`;

function preference(
  handler: typeof mute,
  body: unknown = feedback,
  extra: Record<string, string> = {}
) {
  const headers = protocolRequestHeaders();
  headers.set("content-type", "application/json");
  for (const [key, value] of Object.entries(extra)) {
    headers.set(key, value);
  }
  return handler(
    new Request("http://localhost/api/protocols/bluesky/feedback", {
      body: JSON.stringify(body),
      headers,
      method: handler === undo ? "DELETE" : "POST",
    })
  );
}

test("authenticates feedback, stores just the post identity, and removes it on Undo", async () => {
  const guest = await preference(mute);
  expect(guest.status).toBe(401);
  expect(await redis.exists(feedbackKey())).toBe(0);
  viewer = reader;
  const accepted = await preference(mute, feedback, {
    "x-request-id": "<unsafe>",
  });
  expect(accepted.status).toBe(200);
  expect(accepted.headers.get("cache-control")).toBe("private, no-store");
  expect(accepted.headers.get("x-request-id")).toMatch(/^[A-Za-z0-9-]+$/u);
  expect(await redis.zrange(feedbackKey(), 0, -1)).toEqual([
    externalFeedbackKey(feedback),
  ]);
  expect(await redis.ttl(feedbackKey())).toBeGreaterThan(0);
  const removed = await preference(undo);
  expect(removed.status).toBe(200);
  expect(await redis.zcard(feedbackKey())).toBe(0);
});

test("rejects mismatched identities, cross-site writes and oversized bodies before Redis writes", async () => {
  viewer = reader;
  const responses = await Promise.all([
    preference(mute, {
      ...feedback,
      authorId: "did:plc:someoneelse",
      scope: "author",
    }),
    preference(mute, { ...feedback, postId: "native-post" }),
    preference(mute, feedback, { origin: "https://hostile.example" }),
    preference(mute, { ...feedback, payload: "x".repeat(3000) }),
  ]);
  expect(responses.map(({ status }) => status)).toEqual([400, 400, 403, 400]);
  expect(await redis.exists(feedbackKey())).toBe(0);
});

test("a Redis type error makes preference writes retryable without leaking storage details", async () => {
  viewer = reader;
  await redis.set(feedbackKey(), "an invalid key type");
  const failed = await preference(mute);
  expect(failed.status).toBe(503);
  expect(await failed.text()).not.toMatch(/Redis|WRONGTYPE/u);
  await redis.del(feedbackKey());
  const recovered = await preference(mute);
  expect(recovered.status).toBe(200);
});

test("only the signed-in viewer can reconcile Mastodon mutes and undo", async () => {
  const endpoint = "http://localhost/api/protocols/bluesky/feedback";
  const read = () => preferences(new Request(endpoint));
  const guest = await read();
  expect(guest.status).toBe(401);
  viewer = reader;
  const authorId = "https://mastodon.social/users/test";
  const value = {
    authorId,
    postId: `${authorId}/statuses/42`,
    scope: "author",
  };
  await preference(mute, value);
  const result = await read();
  expect(result.headers.get("cache-control")).toContain("no-store");
  expect(await result.json()).toEqual({
    viewer: reader,
    excluded: [`author:${authorId}`],
  });
  await preference(undo, value);
  const restored = await read();
  expect(await restored.json()).toEqual({ viewer: reader, excluded: [] });
});
