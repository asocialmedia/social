// Async fixtures preserve the production transport and storage promise contracts.
// oxlint-disable require-await
// These tests deliberately control unresolved network promises and verify unsafe source URLs.
// oxlint-disable promise/avoid-new, no-script-url
import { describe, expect, test } from "bun:test";

import { BoundedCache } from "../cache";
import { ProtocolError } from "../contracts";
import { authorDid, postFixture, profileFixture } from "../testing/fixtures";
import { BlueskyClient } from "./client";
import type { ProtocolFetch } from "./client";
import { normalizePost, normalizeSegments } from "./normalize";
import { postViewSchema } from "./schemas";

function mockRepositoryIdentity(
  url: string,
  endpoint = "https://fern.us-east.host.bsky.network"
) {
  const did = new URL(url).pathname.slice(1);
  return Response.json({
    id: did,
    service: [
      {
        id: "#atproto_pds",
        serviceEndpoint: endpoint,
        type: "AtprotoPersonalDataServer",
      },
    ],
  });
}

test("malformed generator responses cool down without blocking healthy generators", async () => {
  let now = 0;
  let reads = 0;
  const failed = `at://${authorDid}/app.bsky.feed.generator/malformed`;
  const client = new BlueskyClient({
    fetch: async (url) => {
      if (new URL(url).searchParams.get("feed") !== failed) {
        return Response.json({ feed: [] });
      }
      reads += 1;
      return Response.json({ feed: "invalid" });
    },
    maxRetries: 0,
    now: () => now,
  });
  await expect(client.getFeed(failed)).rejects.toMatchObject({
    code: "invalid_response",
  });
  await expect(
    client.getFeed(failed, { cursor: "next" })
  ).rejects.toMatchObject({ code: "unavailable" });
  expect(reads).toBe(1);
  expect(
    await client.getFeed(`at://${authorDid}/app.bsky.feed.generator/healthy`)
  ).toMatchObject({ items: [] });
  now = 60_001;
  await expect(client.getFeed(failed)).rejects.toMatchObject({
    code: "invalid_response",
  });
  expect(reads).toBe(2);
  client.close();
});

test("a rate-limited generator respects Retry-After without blocking a post lookup", async () => {
  const generator = `at://${authorDid}/app.bsky.feed.generator/throttled`;
  let feedReads = 0;
  const client = new BlueskyClient({
    fetch: async (url) => {
      if (new URL(url).searchParams.get("feed") === generator) {
        feedReads += 1;
        return Response.json(
          {},
          { headers: { "retry-after": "45" }, status: 429 }
        );
      }
      return Response.json({ posts: [] });
    },
  });
  await expect(client.getFeed(generator)).rejects.toMatchObject({
    code: "rate_limited",
  });
  await expect(
    client.getFeed(generator, { cursor: "next" })
  ).rejects.toMatchObject({ code: "rate_limited" });
  expect(await client.getPosts([postFixture.uri])).toEqual([]);
  expect(feedReads).toBe(1);
  client.close();
});

test("rejected social repository reads pause per actor instead of retrying every registry pass", async () => {
  let now = 0;
  let reads = 0;
  const client = new BlueskyClient({
    fetch: async (url) => {
      if (new URL(url).hostname === "plc.directory") {
        return mockRepositoryIdentity(url);
      }
      if (new URL(url).searchParams.get("repo") !== authorDid) {
        return Response.json({ records: [] });
      }
      reads += 1;
      return Response.json({ error: "RepoNotFound" }, { status: 400 });
    },
    maxRetries: 0,
    now: () => now,
  });
  await expect(client.getPublicSocialRecords(authorDid)).rejects.toMatchObject({
    code: "invalid_input",
  });
  const firstReads = reads;
  now = 30_001;
  await expect(client.getPublicSocialRecords(authorDid)).rejects.toMatchObject({
    code: "invalid_input",
  });
  expect(reads).toBe(firstReads);
  expect(await client.getPublicSocialRecords("did:plc:other")).toEqual([]);
  now = 300_001;
  await expect(client.getPublicSocialRecords(authorDid)).rejects.toMatchObject({
    code: "invalid_input",
  });
  expect(reads).toBeGreaterThan(firstReads);
  client.close();
});

describe("Bluesky public read boundary", () => {
  test("profile search normalizes public profiles, filters restricted authors, and caches identical reads", async () => {
    const urls: string[] = [];
    const client = new BlueskyClient({
      fetch: async (url, init) => {
        urls.push(url);
        expect(new Headers(init.headers).has("authorization")).toBe(false);
        return Response.json({
          actors: [
            profileFixture,
            {
              ...profileFixture,
              did: "did:plc:restricted",
              labels: [
                {
                  cts: "2026-10-16T10:00:00.000Z",
                  src: authorDid,
                  uri: `at://${authorDid}/app.bsky.actor.profile/self`,
                  val: "!hide",
                },
              ],
            },
          ],
        });
      },
    });
    const profiles = await client.searchActors("  bluesky  ", 6);
    expect(profiles).toHaveLength(1);
    expect(profiles[0]).toMatchObject({
      handle: "bsky.app",
      id: authorDid,
      source: "bluesky",
    });
    expect(new URL(urls[0] ?? "").pathname).toBe(
      "/xrpc/app.bsky.actor.searchActors"
    );
    expect(new URL(urls[0] ?? "").searchParams.get("q")).toBe("bluesky");
    await client.searchActors("bluesky", 6);
    expect(urls).toHaveLength(1);
    await client.searchActorsPage("bluesky", 6, "page-two");
    expect(new URL(urls[1] ?? "").searchParams.get("cursor")).toBe("page-two");
    await expect(client.searchActors("x".repeat(81))).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(client.searchActors("bluesky", 100)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(urls).toHaveLength(2);
  });
  test("search uses the public AppView search host without forwarding credentials", async () => {
    const calls: string[] = [];
    const client = new BlueskyClient({
      fetch: async (url, options) => {
        calls.push(url);
        expect(new Headers(options.headers).has("authorization")).toBe(false);
        return Response.json({ posts: [] });
      },
    });
    await client.searchPosts("software", "top");
    expect(new URL(calls[0] ?? "").origin).toBe("https://api.bsky.app");
  });
  test("transient reads retry once while invalid responses never retry", async () => {
    let calls = 0;
    const waits: number[] = [];
    const client = new BlueskyClient({
      fetch: async () => {
        calls += 1;
        return calls === 1
          ? new Response(null, { status: 503 })
          : Response.json(profileFixture);
      },
      wait: async (milliseconds) => {
        waits.push(milliseconds);
      },
    });
    const profile = await client.getProfile("bsky.app");
    expect(profile.id).toBe(authorDid);
    expect(calls).toBe(2);
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeGreaterThanOrEqual(250);
    expect(waits[0]).toBeLessThan(500);
    client.invalidate();
    const invalid = new BlueskyClient({
      fetch: async () => {
        calls += 1;
        return Response.json({ invalid: true });
      },
      wait: async () => {
        throw new Error("Invalid data must not retry");
      },
    });
    await expect(invalid.getProfile("bsky.app")).rejects.toMatchObject({
      code: "invalid_response",
    });
    expect(calls).toBe(3);
  });

  test("circuit opens after repeated failures and allows one recovery probe", async () => {
    let now = 1000;
    let calls = 0;
    let recover: ((response: Response) => void) | undefined;
    const client = new BlueskyClient({
      fetch: async () => {
        calls += 1;
        return calls <= 5
          ? new Response(null, { status: 503 })
          : new Promise((resolve) => {
              recover = resolve;
            });
      },
      maxRetries: 0,
      now: () => now,
    });
    for (let index = 0; index < 6; index += 1) {
      // oxlint-disable-next-line no-await-in-loop -- sequential failures open the circuit.
      await expect(
        client.getProfile(`account${index}.test`)
      ).rejects.toMatchObject({ code: "unavailable" });
    }
    expect(calls).toBe(5);
    now += 40_000;
    const probe = client.getProfile("bsky.app");
    await expect(client.getProfile("other.test")).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(calls).toBe(6);
    recover?.(Response.json(profileFixture));
    await probe;
    const next = client.getProfile("other.test");
    recover?.(Response.json(profileFixture));
    await next;
    expect(calls).toBe(7);
  });

  test("visibility failures neither admit recommendations nor block independent profiles", async () => {
    const client = new BlueskyClient({
      allowExplicitMedia: true,
      fetch: async (url) =>
        new URL(url).pathname.endsWith("getRecord")
          ? new Response(null, { status: 503 })
          : Response.json(profileFixture),
      maxRetries: 0,
    });
    try {
      for (let index = 0; index < 5; index += 1) {
        // oxlint-disable-next-line no-await-in-loop -- exercise consecutive failures.
        await expect(
          client.allowsRecommendations(`did:plc:visibility${index}`)
        ).rejects.toMatchObject({ code: "unavailable" });
      }
      const profile = await client.getProfile("bsky.app");
      expect(profile.handle).toBe(profileFixture.handle);
    } finally {
      client.close();
    }
  });

  test("a rejected actor gets a bounded cooldown without delaying other profiles", async () => {
    let now = 1000;
    let failedReads = 0;
    const client = new BlueskyClient({
      fetch: async (url) => {
        if (new URL(url).searchParams.get("actor") === "missing.test") {
          failedReads += 1;
          return Response.json({ error: "ProfileNotFound" }, { status: 400 });
        }
        return Response.json(profileFixture);
      },
      now: () => now,
    });
    try {
      await expect(client.getProfile("missing.test")).rejects.toMatchObject({
        code: "invalid_input",
      });
      await expect(client.getProfile("missing.test")).rejects.toMatchObject({
        code: "invalid_input",
      });
      expect(failedReads).toBe(1);
      const profile = await client.getProfile("bsky.app");
      expect(profile.handle).toBe(profileFixture.handle);
      now += 300_001;
      await expect(client.getProfile("missing.test")).rejects.toMatchObject({
        code: "invalid_input",
      });
      expect(failedReads).toBe(2);
    } finally {
      client.close();
    }
  });

  test("shutdown releases a stalled read without requiring fetch to honor abort", async () => {
    let calls = 0;
    const client = new BlueskyClient({
      fetch: () => {
        calls += 1;
        return new Promise(() => {});
      },
    });
    const pending = client.getProfile("bsky.app");
    client.close();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    await expect(client.getProfile("other.test")).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(calls).toBe(1);
  });

  test("fetches and caches a profile without creating a native identity", async () => {
    const calls: { url: string; options: RequestInit }[] = [];
    const client = new BlueskyClient({
      fetch: async (url, options) => {
        calls.push({ options, url });
        return Response.json(profileFixture);
      },
    });
    const first = await client.getProfile("bsky.app");
    first.displayName = "client mutation";
    const second = await client.getProfile("bsky.app");
    expect(second.id).toBe(authorDid);
    expect(second.displayName).toBe("Bluesky");
    expect(second).not.toHaveProperty("userId");
    expect(second).not.toHaveProperty("aura");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url.startsWith("https://public.api.bsky.app/xrpc/")).toBe(
      true
    );
    expect(calls[0]?.options.redirect).toBe("error");
    expect(new Headers(calls[0]?.options.headers).has("authorization")).toBe(
      false
    );
  });

  test("rejects arbitrary URLs and unsupported tabs before any network access", async () => {
    let calls = 0;
    const client = new BlueskyClient({
      fetch: async () => {
        calls += 1;
        return Response.json({});
      },
    });
    await expect(
      client.getProfile("http://localhost/private")
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(client.getFeed("https://example.com")).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(
      client.getPost("at://bad/app.bsky.feed.post/a")
    ).rejects.toMatchObject({ code: "invalid_input" });
    // @ts-expect-error Unsupported tabs must also be rejected for untyped callers.
    const unsupported = client.getAuthorFeed("bsky.app", "likes");
    await expect(unsupported).rejects.toMatchObject({ code: "invalid_input" });
    expect(calls).toBe(0);
  });

  test("enforces visibility, deduplicates pages and retains upstream cursors", async () => {
    const client = new BlueskyClient({
      fetch: async (url) =>
        url.includes("getProfile")
          ? Response.json(profileFixture)
          : Response.json({
              cursor: "next-page",
              feed: [
                { post: postFixture },
                { post: postFixture },
                {
                  post: {
                    ...postFixture,
                    labels: [
                      {
                        cts: "2026-10-16T10:00:00.000Z",
                        src: authorDid,
                        uri: postFixture.uri,
                        val: "porn",
                      },
                    ],
                    uri: `at://${authorDid}/app.bsky.feed.post/hidden`,
                  },
                },
              ],
            }),
    });
    const page = await client.getAuthorFeed("bsky.app", "media");
    expect(page.items.map((post) => post.id)).toEqual([postFixture.uri]);
    expect(page.cursor).toBe("next-page");
    const hidden = new BlueskyClient({
      fetch: async () =>
        Response.json({
          ...profileFixture,
          labels: [
            {
              cts: "2026-10-16T10:00:00.000Z",
              src: authorDid,
              uri: authorDid,
              val: "!no-unauthenticated",
            },
          ],
        }),
    });
    await expect(hidden.getAuthorFeed("bsky.app")).rejects.toMatchObject({
      code: "restricted",
    });
  });

  test("uses the media filter and excludes non-replies from Replies", async () => {
    const urls: string[] = [];
    const client = new BlueskyClient({
      fetch: async (url) => {
        urls.push(url);
        return url.includes("getProfile")
          ? Response.json(profileFixture)
          : Response.json({
              feed: [
                { post: postFixture },
                {
                  post: {
                    ...postFixture,
                    record: {
                      ...postFixture.record,
                      reply: { parent: { uri: postFixture.uri } },
                    },
                    uri: `at://${authorDid}/app.bsky.feed.post/reply`,
                  },
                },
              ],
            });
      },
    });
    await client.getAuthorFeed("bsky.app", "media", { limit: 2 });
    expect(new URL(urls[1] ?? "").searchParams.get("filter")).toBe(
      "posts_with_media"
    );
    const replies = await client.getAuthorFeed("bsky.app", "replies");
    expect(replies.items).toHaveLength(1);
    expect(replies.items[0]?.replyTo).toBe(postFixture.uri);
  });

  test("coalesces identical requests and bounds unrelated concurrent requests", async () => {
    let resolveFetch: ((response: Response) => void) | undefined;
    let calls = 0;
    const client = new BlueskyClient({
      fetch: async () => {
        calls += 1;
        return new Promise((resolve) => {
          resolveFetch = resolve;
        });
      },
      maxConcurrentRequests: 1,
    });
    const first = client.getProfile("bsky.app");
    const second = client.getProfile("bsky.app");
    await expect(client.getProfile("other.test")).rejects.toMatchObject({
      code: "capacity",
    });
    resolveFetch?.(Response.json(profileFixture));
    const profiles = await Promise.all([first, second]);
    expect(profiles).toHaveLength(2);
    expect(calls).toBe(1);
  });

  test("honors a bounded upstream cooldown without automatic retry storms", async () => {
    let now = 10_000;
    let calls = 0;
    const client = new BlueskyClient({
      fetch: async () => {
        calls += 1;
        return new Response("private upstream body", {
          headers: { "retry-after": "99999" },
          status: 429,
        });
      },
      now: () => now,
    });
    const firstError = await client
      .getProfile("bsky.app")
      .then(() => null)
      .catch((error: { code?: string; retryAfterSeconds?: number }) => error);
    expect(firstError?.code).toBe("rate_limited");
    // Nonnegative jitter keeps the cooldown at or above the capped 300s retry-after.
    expect(firstError?.retryAfterSeconds).toBeGreaterThanOrEqual(300);
    expect(firstError?.retryAfterSeconds).toBeLessThanOrEqual(375);
    await expect(client.getProfile("other.test")).rejects.toMatchObject({
      code: "rate_limited",
    });
    expect(calls).toBe(1);
    now += 376_000;
    await expect(client.getProfile("other.test")).rejects.toBeInstanceOf(
      ProtocolError
    );
    expect(calls).toBe(2);
  });

  test("bounds response bodies and validates JSON and schemas", async () => {
    for (const response of [
      new Response("not JSON"),
      Response.json({ did: 123 }),
      new Response("x".repeat(2048)),
      new Response("x", { headers: { "content-length": "2048" } }),
    ]) {
      const client = new BlueskyClient({
        fetch: async () => response,
        maxResponseBytes: 1024,
      });
      // Each fixture has an independent client and consumed response body.
      // oxlint-disable-next-line no-await-in-loop
      await expect(client.getProfile("bsky.app")).rejects.toMatchObject({
        code: "invalid_response",
      });
    }
  });

  test("timeouts release capacity and diagnostics never include payloads", async () => {
    const diagnostics: unknown[] = [];
    const client = new BlueskyClient({
      fetch: abortingFetcher,
      maxConcurrentRequests: 1,
      observe: (diagnostic) => {
        diagnostics.push(diagnostic);
      },
      timeoutMs: 5,
    });
    await expect(client.getProfile("bsky.app")).rejects.toMatchObject({
      code: "unavailable",
    });
    await expect(client.getProfile("other.test")).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(diagnostics).toHaveLength(4);
    expect(JSON.stringify(diagnostics)).not.toContain("sensitive");
    expect(JSON.stringify(diagnostics)).not.toContain("bsky.app");
  });

  test("invalidation cannot let an old in-flight read repopulate the cache", async () => {
    let finish: ((response: Response) => void) | undefined;
    const cache = new BoundedCache();
    const client = new BlueskyClient({
      cache,
      fetch: async () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    const pending = client.getProfile("bsky.app");
    client.invalidate();
    finish?.(Response.json(profileFixture));
    await pending;
    expect(cache.size).toBe(0);
  });

  test("missing post stays distinct from a network failure", async () => {
    const missing = new BlueskyClient({
      fetch: async () => Response.json({ posts: [] }),
    });
    expect(await missing.getPost(postFixture.uri)).toBeNull();
    const offline = new BlueskyClient({
      fetch: async () => new Response("", { status: 503 }),
    });
    await expect(offline.getPost(postFixture.uri)).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  test("fetches a post thread with nested replies and maps reply targets", async () => {
    const replyUri = `at://${authorDid}/app.bsky.feed.post/reply1`;
    const subReplyUri = `at://${authorDid}/app.bsky.feed.post/reply2`;
    const threadData = {
      thread: {
        $type: "app.bsky.feed.defs#threadViewPost",
        post: postFixture,
        replies: [
          {
            $type: "app.bsky.feed.defs#threadViewPost",
            post: {
              ...postFixture,
              record: {
                $type: "app.bsky.feed.post",
                createdAt: "2026-10-16T10:02:00.000Z",
                reply: { parent: { uri: postFixture.uri } },
                text: "First reply",
              },
              uri: replyUri,
            },
            replies: [
              {
                $type: "app.bsky.feed.defs#threadViewPost",
                post: {
                  ...postFixture,
                  record: {
                    $type: "app.bsky.feed.post",
                    createdAt: "2026-10-16T10:04:00.000Z",
                    reply: { parent: { uri: replyUri } },
                    text: "Nested response",
                  },
                  uri: subReplyUri,
                },
                replies: [],
              },
              {
                // Malformed or blocked reply node should auto-heal and be skipped
                $type: "app.bsky.feed.defs#blockedPost",
                author: { did: "did:plc:blocked" },
                blocked: true,
                uri: "at://did:plc:blocked/app.bsky.feed.post/bad",
              },
            ],
          },
        ],
      },
    };
    const client = new BlueskyClient({
      fetch: async () => Response.json(threadData),
    });
    const thread = await client.getPostThread(postFixture.uri);
    expect(thread.post?.id).toBe(postFixture.uri);
    expect(thread.replies).toHaveLength(2);
    expect(thread.replies[0]?.id).toBe(replyUri);
    expect(thread.replies[0]?.replyTo).toBe(postFixture.uri);
    expect(thread.replies[1]?.id).toBe(subReplyUri);
    expect(thread.replies[1]?.replyTo).toBe(replyUri);
  });
});

describe("safe Bluesky presentation", () => {
  test("uses UTF-8 facet offsets around emoji without losing text", () => {
    const post = postViewSchema.parse({
      ...postFixture,
      record: {
        ...postFixture.record,
        facets: [
          {
            features: [
              {
                $type: "app.bsky.richtext.facet#link",
                uri: "https://example.com",
              },
            ],
            index: { byteEnd: 9, byteStart: 5 },
          },
        ],
        text: "\uD83E\uDD8B link!",
      },
    });
    expect(normalizeSegments(post)).toEqual([
      { text: "\uD83E\uDD8B " },
      { href: "https://example.com/", text: "link" },
      { text: "!" },
    ]);
    const [facet] = post.record.facets;
    if (facet) {
      facet.index.byteStart = 1;
    }
    expect(normalizeSegments(post)).toEqual([{ text: "\uD83E\uDD8B link!" }]);
  });

  test("rejects unsafe facet links and untrusted media hosts", () => {
    const post = postViewSchema.parse({
      ...postFixture,
      embed: {
        $type: "app.bsky.embed.images#view",
        images: [{ alt: "Unsafe", fullsize: "https://evil.test/private" }],
      },
      record: {
        ...postFixture.record,
        facets: [
          {
            features: [
              {
                $type: "app.bsky.richtext.facet#link",
                uri: "javascript:alert(1)",
              },
            ],
            index: { byteEnd: 5, byteStart: 0 },
          },
        ],
      },
    });
    const result = normalizePost(post);
    expect(result.media).toEqual([]);
    expect(result.segments).toEqual([{ text: "Hello world" }]);
  });

  test("keeps image descriptions and dimensions without copying assets", () => {
    const post = postViewSchema.parse({
      ...postFixture,
      embed: {
        $type: "app.bsky.embed.images#view",
        images: [
          {
            alt: "A butterfly",
            aspectRatio: { height: 600, width: 800 },
            fullsize: "https://cdn.bsky.app/image.jpg",
          },
        ],
      },
    });
    expect(normalizePost(post).media[0]).toMatchObject({
      alt: "A butterfly",
      height: 600,
      url: "https://cdn.bsky.app/image.jpg",
      width: 800,
    });
  });

  test("keeps a restricted quote unavailable without hiding the safe outer post", () => {
    const post = postViewSchema.parse({
      ...postFixture,
      embed: {
        $type: "app.bsky.embed.record#view",
        record: {
          $type: "app.bsky.embed.record#viewRecord",
          ...postFixture,
          labels: [{ val: "porn" }],
          value: postFixture.record,
        },
      },
    });
    const result = normalizePost(post);
    expect(result.unavailableQuote).toBe(true);
    expect(result.quote).toBeUndefined();
  });

  test("rejects an author whose DID does not match the canonical post URI", () => {
    const post = postViewSchema.parse({
      ...postFixture,
      author: { ...profileFixture, did: "did:web:other.test" },
    });
    expect(() => normalizePost(post)).toThrow("Post identity does not match");
  });
});

const abortingFetcher: ProtocolFetch = (_url, options) =>
  new Promise((_resolve, reject) => {
    options.signal?.addEventListener(
      "abort",
      () => reject(new Error("sensitive body")),
      { once: true }
    );
  });

test("live catalog queries use the bounded public transport with topic and continuation parameters", async () => {
  const requests: string[] = [];
  const catalog = {
    feeds: [
      {
        cid: postFixture.cid,
        creator: profileFixture,
        did: authorDid,
        displayName: "Astronomy",
        indexedAt: postFixture.indexedAt,
        uri: `at://${authorDid}/app.bsky.feed.generator/astronomy`,
      },
    ],
  };
  const client = new BlueskyClient({
    fetch: async (url) => {
      requests.push(url);
      return Response.json(catalog);
    },
  });
  const general = await client.getSuggestedFeeds({ limit: 4 });
  const related = await client.getSuggestedFeeds({
    limit: 5,
    query: "astronomy",
  });
  expect(general.items[0]?.displayName).toBe("Astronomy");
  expect(related.items[0]?.uri).toContain("/astronomy");
  expect(requests[0]).toContain("app.bsky.feed.getSuggestedFeeds");
  expect(new URL(requests[1] ?? "").searchParams.get("query")).toBe(
    "astronomy"
  );
  expect(requests[1]).toContain("app.bsky.unspecced.getPopularFeedGenerators");
  await client.getSuggestedFeeds({ limit: 5, query: "astronomy" });
  expect(requests).toHaveLength(2);
});

test("a restricted generator cools down across cursors without blocking healthy feeds, then can recover", async () => {
  let now = Date.now();
  let calls = 0;
  const client = new BlueskyClient({
    fetch: async (url) => {
      calls += 1;
      return new URL(url).searchParams.get("feed")?.endsWith("restricted") &&
        now < 1e15
        ? new Response(null, { status: 403 })
        : Response.json({ feed: [] });
    },
    now: () => now,
  });
  const restricted = "at://did:plc:fixture/app.bsky.feed.generator/restricted";
  await expect(client.getFeed(restricted)).rejects.toMatchObject({
    code: "restricted",
  });
  await expect(
    client.getFeed(restricted, { cursor: "another-page" })
  ).rejects.toMatchObject({ code: "restricted" });
  expect(calls).toBe(1);
  await client.getFeed("at://did:plc:fixture/app.bsky.feed.generator/healthy");
  expect(calls).toBe(2);
  now = 1e15;
  await client.getFeed(restricted);
  expect(calls).toBe(3);
  client.close();
});

test("discovery search sends its freshness window to AppView", async () => {
  const client = new BlueskyClient({
    fetch: async (url) => {
      expect(new URL(url).searchParams.get("since")).toBe(
        "2026-10-18T00:00:00.000Z"
      );
      expect(new URL(url).searchParams.get("until")).toBe(
        "2026-10-19T00:00:00.000Z"
      );
      return Response.json({ posts: [] });
    },
  });
  await client.searchPosts("engineering", "latest", {
    since: "2026-10-18T00:00:00.000Z",
    until: "2026-10-19T00:00:00.000Z",
  });
  client.close();
});

test("failures in independent feed generators cannot open the AppView-wide breaker", async () => {
  const client = new BlueskyClient({
    fetch: async (url) =>
      new URL(url).pathname.endsWith("getFeed")
        ? new Response(null, { status: 503 })
        : Response.json(profileFixture),
    maxRetries: 0,
  });
  for (let index = 0; index < 6; index += 1) {
    // oxlint-disable-next-line no-await-in-loop -- independent generator failures exercise the breaker threshold.
    await expect(
      client.getFeed(
        `at://did:plc:fixture/app.bsky.feed.generator/failing${index}`
      )
    ).rejects.toMatchObject({ code: "unavailable" });
  }
  expect(await client.getProfile(authorDid)).toMatchObject({ id: authorDid });
  client.close();
});

test("public social bootstrap reads bounded repository records without credentials or post bodies", async () => {
  let identityReads = 0;
  const client = new BlueskyClient({
    fetch: async (url, options) => {
      expect(new Headers(options.headers).has("authorization")).toBe(false);
      expect(options.redirect).toBe("error");
      if (new URL(url).hostname === "plc.directory") {
        identityReads += 1;
        return mockRepositoryIdentity(url);
      }
      expect(new URL(url).origin).toBe(
        "https://fern.us-east.host.bsky.network"
      );
      const collection = new URL(url).searchParams.get("collection") ?? "";
      return Response.json({
        records: [
          {
            cid: postFixture.cid,
            uri: `at://${authorDid}/${collection}/fixture`,
            value: {
              $type: collection,
              createdAt: new Date().toISOString(),
              subject:
                collection === "app.bsky.graph.follow"
                  ? "did:plc:other"
                  : { cid: postFixture.cid, uri: postFixture.uri },
            },
          },
        ],
      });
    },
    maxConcurrentRequests: 4,
  });
  const records = await client.getPublicSocialRecords(authorDid);
  expect(identityReads).toBe(1);
  expect(records.map((record) => record.action).toSorted()).toEqual([
    "follow",
    "like",
    "repost",
  ]);
  expect(
    records.every(
      (record) =>
        !Object.hasOwn(record, "value") && !Object.hasOwn(record, "text")
    )
  ).toBe(true);
  client.close();
});

test("public repository identity cannot send requests outside the managed PDS hosts", async () => {
  const fetches: string[] = [];
  const client = new BlueskyClient({
    fetch: (url) => {
      fetches.push(new URL(url).origin);
      return Promise.resolve(mockRepositoryIdentity(url, "https://127.0.0.1"));
    },
  });
  await expect(client.getPublicSocialRecords(authorDid)).rejects.toMatchObject({
    code: "restricted",
  });
  expect(fetches).toEqual(["https://plc.directory"]);
  client.close();
});

test("a restricted public repository does not cool down other actors' social records", async () => {
  const other = "did:plc:other";
  const requested: string[] = [];
  const client = new BlueskyClient({
    fetch: (url) => {
      if (new URL(url).hostname === "plc.directory") {
        return Promise.resolve(mockRepositoryIdentity(url));
      }
      const repo = new URL(url).searchParams.get("repo") ?? "";
      requested.push(repo);
      return Promise.resolve(
        repo === authorDid
          ? new Response(null, { status: 403 })
          : Response.json({ records: [] })
      );
    },
    maxConcurrentRequests: 4,
  });
  await expect(client.getPublicSocialRecords(authorDid)).rejects.toMatchObject({
    code: "restricted",
  });
  expect(await client.getPublicSocialRecords(other)).toEqual([]);
  expect(requested.filter((repo) => repo === other)).toHaveLength(3);
});

test.each([403, 503])(
  "a failed profile search isolates its cooldown (%i)",
  async (status) => {
    const calls: string[] = [];
    const client = new BlueskyClient({
      fetch: async (raw) => {
        const query = new URL(raw).searchParams.get("q") ?? "";
        calls.push(query);
        return query === "failing"
          ? new Response(null, { status })
          : Response.json({ actors: [profileFixture] });
      },
      maxRetries: 0,
    });
    const code = status === 403 ? "restricted" : "unavailable";
    await expect(client.searchActors("failing")).rejects.toMatchObject({
      code,
    });
    await expect(client.searchActors("healthy")).resolves.toHaveLength(1);
    await expect(client.searchActors("failing")).rejects.toMatchObject({
      code,
    });
    expect(calls).toEqual(["failing", "healthy"]);
    client.close();
  }
);

test("a denied search cursor does not cool down its healthy head", async () => {
  let now = 0;
  let reads = 0;
  const client = new BlueskyClient({
    fetch: async (raw) => {
      reads += 1;
      return new URL(raw).searchParams.has("cursor")
        ? new Response(null, { status: 403 })
        : Response.json({ cursor: "denied-page", posts: [] });
    },
    maxRetries: 0,
    now: () => now,
  });
  await client.searchPosts("anime", "top");
  await expect(
    client.searchPosts("anime", "top", { cursor: "denied-page" })
  ).rejects.toMatchObject({ code: "restricted" });
  await expect(client.searchPosts("anime", "top")).resolves.toMatchObject({
    cursor: "denied-page",
  });
  expect(reads).toBe(2);
  now = 35_000;
  await expect(client.searchPosts("anime", "top")).resolves.toMatchObject({
    cursor: "denied-page",
  });
  await expect(
    client.searchPosts("anime", "top", { cursor: "denied-page" })
  ).rejects.toMatchObject({ code: "restricted" });
  expect(reads).toBe(3);
  client.close();
});

test("search date windows still honor the upstream rate-limit pause", async () => {
  let reads = 0;
  const client = new BlueskyClient({
    fetch: async () => {
      reads += 1;
      return new Response(null, {
        headers: { "retry-after": "30" },
        status: 429,
      });
    },
    maxRetries: 0,
    now: () => 0,
  });
  await expect(client.searchPosts("anime", "top")).rejects.toMatchObject({
    code: "rate_limited",
  });
  await expect(
    client.searchPosts("anime", "top", { until: "2026-10-19T00:00:00.000Z" })
  ).rejects.toMatchObject({ code: "rate_limited" });
  await expect(client.searchPosts("software", "top")).rejects.toMatchObject({
    code: "rate_limited",
  });
  expect(reads).toBe(1);
  client.close();
});

test("an invalid continuation does not cool down a healthy feed head", async () => {
  const requested: string[] = [];
  const feed = `at://${authorDid}/app.bsky.feed.generator/healthy`;
  const client = new BlueskyClient({
    fetch: async (raw) => {
      const url = new URL(raw);
      requested.push(url.search);
      return url.searchParams.get("cursor") === "expired"
        ? Response.json({ error: "InvalidCursor" }, { status: 400 })
        : Response.json({ feed: [] });
    },
    maxRetries: 0,
  });
  await expect(
    client.getFeed(feed, { cursor: "expired" })
  ).rejects.toMatchObject({ code: "invalid_input" });
  await expect(
    client.getFeed(feed, { cursor: "expired" })
  ).rejects.toMatchObject({ code: "invalid_input" });
  await expect(client.getFeed(feed)).resolves.toMatchObject({ items: [] });
  await expect(client.getFeed(feed, { cursor: "good" })).resolves.toMatchObject(
    { items: [] }
  );
  expect(requested).toHaveLength(3);
  client.close();
});

test("invalid public generators cool down across cursors while other feeds stay available", async () => {
  let now = 0;
  const calls: string[] = [];
  const failed = `at://${authorDid}/app.bsky.feed.generator/deleted`;
  const client = new BlueskyClient({
    fetch: async (url) => {
      const feed = new URL(url).searchParams.get("feed") ?? "";
      calls.push(feed);
      return feed === failed
        ? Response.json({ error: "UnknownFeed" }, { status: 400 })
        : Response.json({ feed: [] });
    },
    maxRetries: 0,
    now: () => now,
  });
  await expect(client.getFeed(failed)).rejects.toMatchObject({
    code: "invalid_input",
  });
  await expect(
    client.getFeed(failed, { cursor: "another-page" })
  ).rejects.toMatchObject({ code: "invalid_input" });
  await client.getFeed(`at://${authorDid}/app.bsky.feed.generator/healthy`);
  expect(calls.filter((feed) => feed === failed)).toHaveLength(1);
  now = 300_001;
  await expect(client.getFeed(failed)).rejects.toMatchObject({
    code: "invalid_input",
  });
  expect(calls.filter((feed) => feed === failed)).toHaveLength(2);
});

test("strict presence lookups distinguish restricted source posts from confirmed absence", async () => {
  const client = new BlueskyClient({
    fetch: async () =>
      Response.json({
        posts: [
          {
            ...postFixture,
            labels: [
              {
                cts: "2026-10-16T10:00:00.000Z",
                src: authorDid,
                uri: postFixture.uri,
                val: "!hide",
              },
            ],
          },
        ],
      }),
  });
  expect(await client.getPosts([postFixture.uri])).toEqual([]);
  await expect(client.getPosts([postFixture.uri], true)).rejects.toMatchObject({
    code: "restricted",
  });
  const missing = new BlueskyClient({
    fetch: async () => Response.json({ posts: [] }),
  });
  expect(await missing.getPosts([postFixture.uri], true)).toEqual([]);
});

test("video search uses the official filtered query and preserves language, window, cursor, and sorting", async () => {
  const requests: URL[] = [];
  const client = new BlueskyClient({
    fetch: async (url) => {
      requests.push(new URL(url));
      return Response.json({ cursor: "video-next", posts: [postFixture] });
    },
  });
  try {
    const page = await client.searchPosts("anime", "latest", {
      cursor: "video-cursor",
      hasVideo: true,
      language: "en-IN",
      limit: 50,
      since: "2026-10-18T00:00:00.000Z",
      until: "2026-10-19T00:00:00.000Z",
    });
    expect(page.cursor).toBe("video-next");
    expect(page.items).toHaveLength(1);
    const [url] = requests;
    if (!url) {
      throw new Error("Expected a video search request");
    }
    expect(url.origin).toBe("https://api.bsky.app");
    expect(url.pathname).toBe("/xrpc/app.bsky.feed.searchPostsV2");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      cursor: "video-cursor",
      hasVideo: "true",
      languages: "en",
      limit: "50",
      query: "anime",
      since: "2026-10-18T00:00:00.000Z",
      sort: "recent",
      until: "2026-10-19T00:00:00.000Z",
    });
    expect(url.searchParams.has("q")).toBe(false);
    await client.searchPosts("anime", "top", { hasVideo: true });
    expect(requests[1]?.searchParams.get("sort")).toBe("top");
    await client.searchPosts("anime", "top");
    expect(requests[2]?.pathname).toBe("/xrpc/app.bsky.feed.searchPosts");
    expect(requests[2]?.searchParams.get("q")).toBe("anime");
  } finally {
    client.close();
  }
});

test("hashtag searches send the official tag filter and preserve pagination", async () => {
  const urls: URL[] = [];
  const client = new BlueskyClient({
    fetch: async (url) => {
      urls.push(new URL(url));
      return Response.json({ cursor: "next-source-page", posts: [] });
    },
  });
  try {
    const page = await client.searchPosts("#onepiece", "latest", {
      cursor: "source-page",
      tag: "onepiece",
    });
    expect(page.cursor).toBe("next-source-page");
    expect(urls[0]?.searchParams.getAll("tag")).toEqual(["onepiece"]);
    expect(urls[0]?.searchParams.get("cursor")).toBe("source-page");
    expect(urls[0]?.searchParams.get("sort")).toBe("latest");
  } finally {
    client.close();
  }
});

test("a malformed continuation cools down independently of the feed head", async () => {
  const requests: (string | null)[] = [];
  const feed = `at://${authorDid}/app.bsky.feed.generator/healthy`;
  const client = new BlueskyClient({
    fetch: async (raw) => {
      const cursor = new URL(raw).searchParams.get("cursor");
      requests.push(cursor);
      return Response.json(cursor ? { feed: "invalid" } : { feed: [] });
    },
    maxRetries: 0,
  });
  await expect(client.getFeed(feed, { cursor: "bad" })).rejects.toMatchObject({
    code: "invalid_response",
  });
  await expect(client.getFeed(feed, { cursor: "bad" })).rejects.toMatchObject({
    code: "unavailable",
  });
  await expect(client.getFeed(feed)).resolves.toMatchObject({ items: [] });
  expect(requests).toEqual(["bad", null]);
  client.close();
});

test("profile outages cannot disable healthy post reads and a post success cannot reset profile backoff", async () => {
  let profileReads = 0;
  const client = new BlueskyClient({
    fetch: async (url) => {
      if (new URL(url).pathname.endsWith("getPosts")) {
        return Response.json({ posts: [postFixture] });
      }
      profileReads += 1;
      return new Response(null, { status: 503 });
    },
    maxRetries: 0,
  });
  for (let index = 0; index < 5; index += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each failed lookup counts toward the breaker.
    await expect(
      client.getProfile(`offline${index}.test`)
    ).rejects.toMatchObject({ code: "unavailable" });
  }
  expect(await client.getPosts([postFixture.uri])).toHaveLength(1);
  await expect(client.getProfile("another.test")).rejects.toMatchObject({
    code: "unavailable",
  });
  expect(profileReads).toBe(5);
});

test("short bursts queue and identical waiting reads share one upstream call", async () => {
  const first = Promise.withResolvers<Response>();
  let requests = 0;
  const client = new BlueskyClient({
    maxConcurrentRequests: 1,
    queueWaitMs: 500,
    fetch: async () => {
      requests += 1;
      return requests === 1 ? first.promise : Response.json(profileFixture);
    },
  });
  const a = client.getProfile(authorDid);
  const b = client.getProfile("did:plc:another");
  const c = client.getProfile("did:plc:another");
  expect(requests).toBe(1);
  first.resolve(Response.json(profileFixture));
  await Promise.all([a, b, c]);
  expect(requests).toBe(2);
});

test("AppView feed and catalog 404s retain retry hints without quarantining the input", async () => {
  const client = new BlueskyClient({
    fetch: async (url) =>
      url.includes("getProfile")
        ? Response.json(profileFixture)
        : new Response("No route", {
            headers: { "retry-after": "21" },
            status: 404,
          }),
    maxRetries: 0,
  });
  try {
    const failure = { code: "unavailable", retryAfterSeconds: 21 };
    await expect(client.getAuthorFeed(authorDid)).rejects.toMatchObject(
      failure
    );
    await expect(
      client.getFeed(`at://${authorDid}/app.bsky.feed.generator/live`)
    ).rejects.toMatchObject(failure);
    await expect(client.getSuggestedFeeds()).rejects.toMatchObject(failure);
    await expect(
      client.getSuggestedFeeds({ query: "news" })
    ).rejects.toMatchObject(failure);
  } finally {
    client.close();
  }
});

test("only explicit profile and thread misses are definitive during AppView 404s", async () => {
  let now = 0;
  const client = new BlueskyClient({
    fetch: async (url) => {
      if (!now) {
        return new Response("No route", { status: 404 });
      }
      return Response.json(
        { error: url.includes("getProfile") ? "ProfileNotFound" : "NotFound" },
        { status: 404 }
      );
    },
    maxRetries: 0,
    now: () => now,
  });
  try {
    await expect(client.allowsRecommendations(authorDid)).rejects.toMatchObject(
      { code: "unavailable" }
    );
    await expect(client.getPostThread(postFixture.uri)).rejects.toMatchObject({
      code: "unavailable",
    });
    now = 5001;
    await expect(client.getProfile(authorDid)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(await client.getPostThread(postFixture.uri)).toEqual({
      post: null,
      replies: [],
    });
  } finally {
    client.close();
  }
});

test("an unavailable profile with a definitive rejection withholds only that author's recommendations", async () => {
  const client = new BlueskyClient({
    fetch: async (url) =>
      url.includes("getProfile")
        ? Response.json({ error: "ProfileNotFound" }, { status: 400 })
        : Response.json({ error: "RecordNotFound" }, { status: 400 }),
  });
  expect(await client.allowsRecommendations(authorDid)).toBeFalse();
  await expect(client.getProfile(authorDid)).rejects.toMatchObject({
    code: "invalid_input",
  });
});

test("unresolvable generators leave cached catalogs until the quarantine expires", async () => {
  const dead = `at://${authorDid}/app.bsky.feed.generator/missing`;
  const live = `at://${authorDid}/app.bsky.feed.generator/active`;
  const diagnostics: unknown[] = [];
  let now = 0;
  let calls = 0;
  const client = new BlueskyClient({
    now: () => now,
    maxRetries: 0,
    observe: (event) => diagnostics.push(event),
    fetch: async (raw) => {
      const url = new URL(raw);
      if (url.pathname.endsWith("/app.bsky.feed.getSuggestedFeeds")) {
        return Response.json({
          cursor: "next",
          feeds: [dead, live].map((uri) => ({
            cid: postFixture.cid,
            creator: profileFixture,
            did: authorDid,
            displayName: "Example",
            indexedAt: postFixture.indexedAt,
            uri,
          })),
        });
      }
      if (url.searchParams.get("feed") === dead) {
        calls += 1;
        return Response.json(
          {
            error: "InvalidRequest",
            message: `Could not resolve feed ${dead}`,
          },
          { status: 400 }
        );
      }
      return Response.json({ feed: [] });
    },
  });
  try {
    const initial = await client.getSuggestedFeeds();
    expect(initial.items).toHaveLength(2);
    await expect(client.getFeed(dead)).rejects.toMatchObject({
      code: "invalid_input",
    });
    const page = await client.getSuggestedFeeds();
    expect(page.items.map((item) => item.uri)).toEqual([live]);
    expect(page.cursor).toBe("next");
    await expect(client.getFeed(live)).resolves.toMatchObject({ items: [] });
    now = 300_001;
    await expect(client.getFeed(dead)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(calls).toBe(1);
    expect(JSON.stringify(diagnostics)).toContain("unresolved_generator");
    expect(JSON.stringify(diagnostics)).not.toContain(authorDid);
    now = 3_600_001;
    const recovered = await client.getSuggestedFeeds();
    expect(recovered.items).toHaveLength(2);
    await expect(client.getFeed(dead)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(calls).toBe(2);
  } finally {
    client.close();
  }
});

test("cached and concurrent post reads retain the original counter observation time", async () => {
  let now = Date.now();
  const first = now;
  let calls = 0;
  const client = new BlueskyClient({
    now: () => now,
    fetch: async () => {
      calls += 1;
      return Response.json({ posts: [postFixture] });
    },
  });
  try {
    const read = async () => {
      const posts = await client.getPosts([postFixture.uri]);
      return posts[0]?.countersObservedAt;
    };
    expect(await Promise.all([read(), read()])).toEqual([first, first]);
    now += 90_000;
    expect(await read()).toBe(first);
    expect(calls).toBe(1);
    now += 31_000;
    expect(await read()).toBe(now);
    expect(calls).toBe(2);
  } finally {
    client.close();
  }
});
