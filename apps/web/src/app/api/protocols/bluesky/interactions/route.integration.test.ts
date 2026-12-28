import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  closeQueueConnections,
  EXTERNAL_MEDIA_SAFETY_QUEUE,
  externalMediaSafetyInput,
  getQueue,
  releaseExternalMediaSafetyClaim,
  retainExternalResponse,
  closePrisma,
  findExternalPost,
  prisma,
  redis,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import { mastodonAttachmentPath } from "@asm/protocols/discovery";

import { post as externalFixture } from "@/lib/protocols/following-feed-fixtures";
import { protocolRequestHeaders } from "@/lib/test-support/protocol-request-headers";

// Service-backed coverage for the interactions GET.
// Keep provider replies deterministic and use real retention, library, and budget state.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run interactions integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer: string | null;
let account: string;
let external: ReturnType<typeof externalFixture>;
const fixtures = new Set<string>();
const providerPosts = new Map<string, ExternalPost>();
const withheld = new Set<string>();
const lookup = mock(
  (
    uris: string[],
    _signal: AbortSignal,
    _requestId: string,
    _recommendations = false,
    requireComplete = false
  ) => {
    if (requireComplete && uris.some((uri) => withheld.has(uri))) {
      return Promise.reject(new Error("Provider withheld a source"));
    }
    return Promise.resolve(
      uris.flatMap((uri) => {
        const source = providerPosts.get(uri);
        return source && !withheld.has(uri) ? [source] : [];
      })
    );
  }
);
const thread = mock(() =>
  Promise.resolve<{ post: ExternalPost | null; replies: ExternalPost[] }>({
    post: null,
    replies: [],
  })
);

mock.module("server-only", () => ({}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
mock.module("@/lib/protocols/service", () => ({
  readBlueskyPosts: lookup,
  readBlueskyThread: thread,
}));
const mastodonRead = mock((_input: { uri: string; kind?: string }) =>
  Promise.resolve({
    post: providerPosts.get(_input.uri) ?? null,
    items: [],
    revealedText: _input.kind === "reveal" ? "Only on request" : undefined,
  })
);
mock.module("@/lib/protocols/mastodon-service", () => ({
  readMastodonResource: mastodonRead,
}));
const mastodon = await import("../../mastodon/interactions/route");
const { GET, POST } = await import("./route");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

beforeEach(async () => {
  viewer = `interactions-${crypto.randomUUID()}`;
  account = viewer;
  external = externalFixture(
    `did:plc:${crypto.randomUUID().replaceAll("-", "")}`,
    1
  );
  providerPosts.set(external.id, external);
  fixtures.add(external.id);
  lookup.mockClear();
  thread.mockClear();
  await createUser(account);
});

afterEach(async () => {
  const keys = await redis.keys(`ratelimit:protocols:*:${account}`);
  if (keys.length > 0) {
    await redis.del(...keys);
  }
  await tables.Users.where({ id: account }).deleteAndCount();
  await tables.ExternalPosts.where((row) =>
    row.uri.in([...fixtures])
  ).deleteAndCount();
  providerPosts.clear();
  fixtures.clear();
  withheld.clear();
});

afterAll(async () => {
  await closeQueueConnections();
  redis.disconnect();
  await closePrisma();
});

function call(query: string) {
  return GET(
    new Request(
      `http://localhost/api/protocols/bluesky/interactions?${query}`,
      { headers: protocolRequestHeaders() }
    )
  );
}

test("requires sign-in for library kinds", async () => {
  viewer = null;
  const response = await call("kind=bookmarks");
  expect(response.status).toBe(401);
});

test("rejects invalid queries before reading", async () => {
  viewer = viewer as string;
  const response = await call("kind=responses&uri=not-a-uri");
  expect(response.status).toBe(400);
});

test("returns an empty responses page from real storage", async () => {
  const uri = `at://did:plc:author/app.bsky.feed.post/${crypto.randomUUID().replaceAll("-", "").slice(0, 8)}`;
  const response = await call(`kind=responses&uri=${encodeURIComponent(uri)}`);
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    comments?: unknown[];
    items?: unknown[];
  };
  expect(body).toBeDefined();
});

function mutate(body: unknown, origin = "http://localhost") {
  const headers = protocolRequestHeaders();
  headers.set("content-type", "application/json");
  headers.set("origin", origin);
  return POST(
    new Request("http://localhost/api/protocols/bluesky/interactions", {
      body: JSON.stringify(body),
      headers,
      method: "POST",
    })
  );
}

test("only a verified provider post can be retained and its bookmark can be removed offline", async () => {
  const body = { action: "bookmark", active: true, uri: external.id };
  const forged = await mutate({ ...body, post: { text: "forged" } });
  expect(forged.status).toBe(400);
  const crossSite = await mutate(body, "https://example.test");
  expect(crossSite.status).toBe(403);
  expect(await findExternalPost(external.id)).toBeNull();
  expect(lookup).not.toHaveBeenCalled();
  const first = await mutate(body);
  expect(first.status).toBe(200);
  const stored = await findExternalPost(external.id);
  expect(stored?.snapshot).toMatchObject({
    id: external.id,
    text: external.text,
  });
  expect(
    await tables.ExternalEngagements.where({ userId: account }).first()
  ).toMatchObject({ bookmarked: true });
  lookup.mockClear();
  const removed = await mutate({ ...body, active: false });
  expect(removed.status).toBe(200);
  expect(lookup).not.toHaveBeenCalled();
  const engagement = await tables.ExternalEngagements.where({
    userId: account,
  }).first();
  expect(engagement?.bookmarked ?? false).toBe(false);
});

test("a withheld source cannot be amplified from an older retained copy", async () => {
  const initial = await mutate({
    action: "bookmark",
    active: true,
    uri: external.id,
  });
  expect(initial.status).toBe(200);
  withheld.add(external.id);
  const response = await mutate({
    action: "amplify",
    active: true,
    uri: external.id,
  });
  expect(response.status).toBe(410);
  expect(thread).not.toHaveBeenCalled();
  expect(
    await tables.ExternalEngagements.where({ userId: account }).first()
  ).toMatchObject({
    bookmarked: true,
    amplified: false,
  });
});

test("a failed provider lookup preserves a retained reference while confirmed absence clears it", async () => {
  const created = await mutate({
    action: "bookmark",
    active: true,
    uri: external.id,
  });
  expect(created.status).toBe(200);
  lookup.mockRejectedValueOnce(new Error("Provider unavailable"));
  const outage = await call("kind=bookmarks");
  expect(outage.status).toBe(503);
  expect(await findExternalPost(external.id)).toMatchObject({
    available: true,
  });
  lookup.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
  const missing = await call("kind=bookmarks");
  expect(missing.status).toBe(200);
  const record = await tables.ExternalPosts.where({ uri: external.id }).first();
  expect(record?.available).toBe(false);
});

function detail(kind?: string) {
  const params = new URLSearchParams({ uri: external.id });
  if (kind) {
    params.set("kind", kind);
  }
  return call(params.toString());
}

test("a queued external comment cannot publish after switching accounts", async () => {
  const response = await mutate({
    action: "comment",
    content: "Previous viewer's draft",
    expectedViewerId: "previous-viewer",
    requestId: crypto.randomUUID(),
    uri: external.id,
  });
  expect(response.status).toBe(409);
  expect(lookup).not.toHaveBeenCalled();
  expect(
    await tables.ExternalComments.where({ userId: account }).all()
  ).toEqual([]);
});

test("local eddie votes on Bluesky can be switched and removed", async () => {
  const created = await mutate({
    action: "comment",
    content: "Local Eddie",
    requestId: crypto.randomUUID(),
    uri: external.id,
  });
  expect(created.status).toBe(200);
  const comment = await tables.ExternalComments.where({
    userId: account,
  }).first();
  if (!comment) {
    throw new Error("Missing local Eddie");
  }
  const vote = await import("@/app/api/comments/[commentId]/vote/route");
  const params = { params: Promise.resolve({ commentId: comment.id }) };
  const url = `http://localhost/api/comments/${comment.id}/vote?external=1`;
  const amplify = await vote.POST(
    new Request(url, { method: "POST", body: JSON.stringify({ value: 1 }) }),
    params
  );
  expect(await amplify.json()).toEqual({ aura: 1, userVote: 1 });
  const mute = await vote.POST(
    new Request(url, { method: "POST", body: JSON.stringify({ value: -1 }) }),
    params
  );
  expect(await mute.json()).toEqual({ aura: -1, userVote: -1 });
  const discussion = await detail("comments");
  expect(await discussion.json()).toMatchObject({
    comments: { items: [{ aura: -1, userVote: -1, source: "asm" }] },
  });
  const undo = await vote.DELETE(
    new Request(url, { method: "DELETE" }),
    params
  );
  expect(await undo.json()).toEqual({ aura: 0, userVote: 0 });
});

test("responses count separately and never appear in either discussion payload", async () => {
  await prisma.transaction(async (tx) => {
    const externalParentId = await retainExternalResponse(
      tx,
      external,
      account
    );
    await tx.orm.public.Posts.create({
      content: "A standalone response",
      externalParentId,
      embedding: [],
      semanticTags: [],
      userId: account,
    });
  });
  const comments = await detail("comments");
  expect(await comments.json()).toMatchObject({
    comments: { items: [] },
  });
  const full = await detail();
  expect(await full.json()).toMatchObject({
    comments: { items: [] },
    post: { asm: { comments: 0, responses: 1 } },
  });
  const responses = await detail("responses");
  expect(await responses.json()).toMatchObject({
    items: [{ content: "A standalone response" }],
  });
});

test("verified thread fallback serves a preview, but verified absence cannot resurrect a retained source", async () => {
  const created = await mutate({
    action: "bookmark",
    active: true,
    uri: external.id,
  });
  expect(created.status).toBe(200);
  lookup.mockRejectedValueOnce(new Error("Provider lookup outage"));
  thread.mockResolvedValueOnce({ post: external, replies: [] });
  const preview = await detail("post");
  expect(preview.status).toBe(200);
  expect(await preview.json()).toMatchObject({ post: { id: external.id } });
  providerPosts.delete(external.id);
  thread.mockResolvedValueOnce({ post: external, replies: [] });
  const absent = await detail();
  expect(absent.status).toBe(200);
  expect(await absent.json()).toEqual({
    comments: { cursor: null, items: [] },
    post: null,
  });
  expect(await findExternalPost(external.id)).toMatchObject({
    available: false,
  });
  const unknown = externalFixture(
    `did:plc:${crypto.randomUUID().replaceAll("-", "")}`,
    4
  ).id;
  const amplify = await mutate({
    action: "amplify",
    active: true,
    uri: unknown,
  });
  expect(amplify.status).toBe(410);
  expect(await findExternalPost(unknown)).toBeNull();
  expect(
    await tables.ExternalEngagements.where({ userId: account }).first()
  ).toMatchObject({ amplified: false });
});

test.each(["bookmarks", "amplified"] as const)(
  "a withheld %s item preserves its healthy peer and its retained source state",
  async (kind) => {
    const other = externalFixture(
      `did:plc:${crypto.randomUUID().replaceAll("-", "")}`,
      2
    );
    providerPosts.set(other.id, other);
    fixtures.add(other.id);
    const action = kind === "bookmarks" ? "bookmark" : "amplify";
    const first = await mutate({ action, active: true, uri: external.id });
    const second = await mutate({ action, active: true, uri: other.id });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    withheld.add(other.id);
    lookup.mockClear();
    const limited = await call(`kind=${kind}`);
    expect(limited.status).toBe(200);
    const body = await limited.json();
    expect(body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          post: expect.objectContaining({ id: external.id }),
          uri: external.id,
        }),
        expect.objectContaining({ post: null, uri: other.id }),
      ])
    );
    expect(
      lookup.mock.calls.filter((args) => args[4]).map(([uris]) => uris)
    ).toEqual([[other.id]]);
    expect(await findExternalPost(other.id)).toMatchObject({ available: true });
    withheld.clear();
    providerPosts.delete(other.id);
    const absent = await call(`kind=${kind}`);
    expect(absent.status).toBe(200);
    expect(await findExternalPost(other.id)).toMatchObject({
      available: false,
    });
    expect(await findExternalPost(external.id)).toMatchObject({
      available: true,
    });
  }
);

test("a fully withheld library remains readable, while detail reads retry without marking it missing", async () => {
  const created = await mutate({
    action: "bookmark",
    active: true,
    uri: external.id,
  });
  expect(created.status).toBe(200);
  withheld.add(external.id);
  const library = await call("kind=bookmarks");
  expect(library.status).toBe(200);
  expect(await library.json()).toMatchObject({
    items: [{ post: null, uri: external.id }],
  });
  const response = await detail();
  expect(response.status).toBe(503);
  expect(response.headers.get("retry-after")).toBe("2");
  expect(await findExternalPost(external.id)).toMatchObject({
    available: true,
  });
});

test("guest discussions never read source presence and map the provider reply tree", async () => {
  viewer = null;
  const noWrite = await mutate({
    action: "bookmark",
    active: true,
    uri: external.id,
  });
  expect(noWrite.status).toBe(401);
  lookup.mockClear();
  thread.mockRejectedValueOnce(new Error("Upstream outage"));
  const comments = await detail("comments");
  expect(comments.status).toBe(200);
  expect(await comments.json()).toEqual({
    partial: true,
    comments: { cursor: null, items: [] },
  });
  expect(lookup).not.toHaveBeenCalled();
  expect(await findExternalPost(external.id)).toBeNull();

  const direct = {
    ...externalFixture("did:plc:parent", 2),
    replyTo: external.id,
    text: "Direct reply",
  };
  const nested = {
    ...externalFixture("did:plc:child", 3),
    replyTo: direct.id,
    text: "Nested reply",
  };
  thread.mockResolvedValueOnce({ post: external, replies: [direct, nested] });
  const discussion = await detail("comments");
  expect(discussion.status).toBe(200);
  expect(await discussion.json()).toMatchObject({
    comments: {
      items: [
        {
          content: direct.text,
          id: direct.id,
          parentId: null,
          rootId: external.id,
          source: "bluesky",
        },
        {
          content: nested.text,
          id: nested.id,
          parentId: direct.id,
          rootId: external.id,
          source: "bluesky",
        },
      ],
    },
  });
  expect(lookup).not.toHaveBeenCalled();
});

test("Mastodon writes use the authoritative post, retry once, stay local and survive a library reload", async () => {
  const actor = "https://mastodon.social/users/team";
  const uri = `${actor}/statuses/42`;
  const now = new Date().toISOString();
  const source: ExternalPost = {
    id: uri,
    source: "mastodon",
    url: "https://mastodon.social/@team/42",
    author: {
      id: actor,
      source: "mastodon",
      handle: "team@mastodon.social",
      url: "https://mastodon.social/@team",
      displayName: "Team",
      labels: [],
      upstreamCounts: {},
    },
    text: "A public status",
    segments: [{ text: "A public status" }],
    upstreamCounts: { likes: 0, replies: 0, reposts: 0, quotes: 0 },
    createdAt: now,
    indexedAt: now,
    revision: now,
    countersObservedAt: Date.now(),
    languages: [],
    tags: [],
    labels: [],
    media: [],
  };
  fixtures.add(uri);
  providerPosts.set(uri, source);
  const base = "http://localhost/api/protocols/mastodon/interactions";
  const readContext = (params: Record<string, string>) =>
    mastodon.GET(
      new Request(`${base}?${new URLSearchParams({ uri, ...params })}`, {
        headers: protocolRequestHeaders(),
      })
    );
  const responses = await readContext({ kind: "responses" });
  expect(await responses.json()).toMatchObject({ items: [], cursor: null });
  const quotedBy = `${actor}/statuses/43`;
  providerPosts.set(quotedBy, { ...source, id: quotedBy, quotedUri: uri });
  const quote = await readContext({ kind: "post", quotedBy });
  expect(await quote.json()).toMatchObject({ post: { id: uri } });
  providerPosts.delete(quotedBy);
  const revoked = await readContext({ kind: "post", quotedBy });
  expect(await revoked.json()).toMatchObject({ post: null });
  providerPosts.set(uri, {
    ...source,
    warning: { sensitive: false, hasText: true },
  });
  const denied = await readContext({ kind: "reveal", revision: "stale" });
  expect(denied.status).toBe(404);
  const revealed = await readContext({ kind: "reveal", revision: now });
  expect(revealed.headers.get("cache-control")).toContain("no-store");
  expect(await revealed.json()).toEqual({ text: "Only on request" });
  providerPosts.set(uri, {
    ...source,
    warning: { sensitive: true, hasText: true },
  });
  const sensitive = await readContext({ kind: "reveal", revision: now });
  expect(sensitive.status).toBe(403);
  providerPosts.set(uri, source);
  const write = (data: object) => {
    const headers = protocolRequestHeaders();
    headers.set("content-type", "application/json");
    headers.set("origin", "http://localhost");
    return mastodon.POST(
      new Request(base, {
        headers,
        method: "POST",
        body: JSON.stringify({ uri, ...data }),
      })
    );
  };
  const statusOf = async (data: object) => {
    const result = await write(data);
    return result.status;
  };
  const comment = {
    action: "comment",
    requestId: crypto.randomUUID(),
    content: "An ASM Eddie",
  };
  expect(await statusOf({ ...comment, post: source })).toBe(400);
  expect(await statusOf(comment)).toBe(200);
  expect(await statusOf(comment)).toBe(200);
  const bookmark = await write({ action: "bookmark", active: true });
  expect(await bookmark.json()).toMatchObject({
    comments: 1,
    bookmarked: true,
  });
  const { GET: sync } = await import("../feedback/route");
  const readActive = (value: string) => {
    const headers = protocolRequestHeaders();
    headers.set("x-asm-active-objects", value);
    return sync(
      new Request("http://localhost/api/protocols/bluesky/feedback", {
        headers,
      })
    );
  };
  const snapshot = await readActive(uri);
  expect(await snapshot.json()).toMatchObject({
    states: { [uri]: { bookmarked: true, comments: 1 } },
  });
  const invalid = await readActive("at://spoof");
  expect(invalid.status).toBe(400);
  const excessive = await readActive(
    Array.from({ length: 21 }).fill(uri).join(",")
  );
  expect(excessive.status).toBe(400);
  const get = () =>
    mastodon.GET(
      new Request(`${base}?${new URLSearchParams({ uri })}`, {
        headers: protocolRequestHeaders(),
      })
    );
  const media = [
    {
      type: "video" as const,
      url: mastodonAttachmentPath(uri, now, 0),
      width: 320,
      height: 480,
      alt: "Video",
    },
  ];
  // The caption contributes to the safety key, so each variant owns a separate job.
  const readPendingVideo = async (video: ExternalPost) => {
    providerPosts.set(uri, video);
    const { key } = externalMediaSafetyInput(video);
    const queue = getQueue(EXTERNAL_MEDIA_SAFETY_QUEUE);
    try {
      const response = await get();
      expect(await redis.exists(`${key}:queued`)).toBe(1);
      return response;
    } finally {
      const job = await queue.getJob(key.split(":").at(-1) ?? "");
      if (job) {
        await releaseExternalMediaSafetyClaim(job.data);
        await job.remove();
      }
    }
  };
  const videoOnlyResponse = await readPendingVideo({
    ...source,
    media,
    text: "",
    segments: [{ text: "" }],
  });
  expect(await videoOnlyResponse.json()).toMatchObject({ post: null });
  const caption = await readPendingVideo({ ...source, media });
  expect(await caption.json()).toMatchObject({
    post: { text: source.text, media: [] },
  });
  providerPosts.set(uri, source);
  const response = await get();
  const data = (await response.json()) as {
    comments: { items: { id: string }[] };
  };
  expect(data.comments.items).toHaveLength(1);
  expect(data.comments.items[0]).toMatchObject({
    content: comment.content,
    source: "asm",
  });
  const child = {
    ...comment,
    requestId: crypto.randomUUID(),
    parentId: data.comments.items[0]?.id,
    content: "A nested ASM Eddie",
  };
  expect(await statusOf(child)).toBe(200);
  expect(await statusOf(child)).toBe(200);
  const reload = await get();
  expect(await reload.json()).toMatchObject({
    post: { asm: { comments: 2 } },
    comments: {
      items: [
        { id: child.parentId },
        { parentId: child.parentId, content: child.content, source: "asm" },
      ],
    },
  });
  const vote = await import("@/app/api/comments/[commentId]/vote/route");
  const commentId = data.comments.items[0]?.id ?? "";
  const params = { params: Promise.resolve({ commentId }) };
  const voteUrl = `http://localhost/api/comments/${commentId}/vote?external=1`;
  const cast = () =>
    vote.POST(
      new Request(voteUrl, {
        method: "POST",
        body: JSON.stringify({ value: 1 }),
      }),
      params
    );
  const voted = await cast();
  expect(await voted.json()).toEqual({ aura: 1, userVote: 1 });
  const votedThread = await get();
  expect(await votedThread.json()).toMatchObject({
    comments: { items: [{ aura: 1, userVote: 1 }, { parentId: commentId }] },
  });
  const legacy = await call("kind=bookmarks");
  expect(await legacy.json()).toMatchObject({ items: [] });
  const saved = await call("kind=bookmarks&federated=1");
  expect(await saved.json()).toMatchObject({
    items: [{ uri, post: { id: uri, asm: { bookmarked: true } } }],
  });
  providerPosts.clear();
  const withheldVote = await cast();
  expect(withheldVote.status).toBe(404);
  const removedVote = await vote.DELETE(
    new Request(voteUrl, { method: "DELETE" }),
    params
  );
  expect(await removedVote.json()).toEqual({ aura: 0, userVote: 0 });
  expect(await statusOf({ action: "amplify", active: true })).toBe(410);
  expect(
    await statusOf({
      action: "delete_comment",
      commentId: data.comments.items[0]?.id,
    })
  ).toBe(200);
  expect(await statusOf({ action: "bookmark", active: false })).toBe(200);
  expect(lookup).not.toHaveBeenCalled();
  expect(thread).not.toHaveBeenCalled();
});
