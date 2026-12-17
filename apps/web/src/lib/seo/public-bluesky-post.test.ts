import { afterAll, beforeEach, expect, mock, test } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";

const read = mock((): Promise<ExternalPost[]> => Promise.resolve([]));
const cacheLife = mock(() => {});
const connection = mock(() => Promise.resolve());
const frameworkError = new Error("prerender interrupted");
mock.module("server-only", () => ({}));
mock.module("next/cache", () => ({ cacheLife }));
mock.module("next/server", () => ({ connection }));
mock.module("next/navigation", () => ({
  unstable_rethrow(error: unknown) {
    if (error === frameworkError) {
      throw error;
    }
  },
}));
mock.module("@/lib/protocols/service", () => ({ readBlueskyPosts: read }));
const { getPublicBlueskyPost } = await import("./public-bluesky-post");
const { ProtocolGatewayError } = await import("@/lib/protocols/gateway");
const originalWarn = console.warn;
const warn = mock(() => {
  expect(connection).toHaveBeenCalledTimes(1);
});
console.warn = warn;
afterAll(() => {
  console.warn = originalWarn;
});
beforeEach(() => {
  read.mockReset();
  connection.mockClear();
  cacheLife.mockClear();
  warn.mockClear();
});
const uri = "at://did:plc:example/app.bsky.feed.post/123";

test("source outages defer logging beyond prerender and keep the preview fallback", async () => {
  read.mockRejectedValue(new Error("media_assessment_pending"));
  expect(await getPublicBlueskyPost(uri)).toBeNull();
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledWith(
    "Public Bluesky preview unavailable",
    "media_assessment_pending"
  );
  expect(cacheLife).toHaveBeenCalledTimes(1);
  expect(cacheLife).toHaveBeenCalledWith({
    expire: 2,
    revalidate: 0,
    stale: 0,
  });
});
test("framework interruptions propagate without logging or replacing the route tree", async () => {
  read.mockRejectedValue(frameworkError);
  await expect(getPublicBlueskyPost(uri)).rejects.toBe(frameworkError);
  expect(connection).toHaveBeenCalledTimes(1);
  expect(warn).not.toHaveBeenCalled();
});
test("a public preview retains the provider's retry delay during throttling", async () => {
  read.mockRejectedValue(
    new ProtocolGatewayError(503, "upstream_unavailable", 30)
  );
  expect(await getPublicBlueskyPost(uri)).toBeNull();
  expect(cacheLife).toHaveBeenCalledWith({
    expire: 31,
    revalidate: 30,
    stale: 0,
  });
});

test("invalid addresses never request a source preview", async () => {
  expect(await getPublicBlueskyPost("https://invalid.test")).toBeNull();
  expect(connection).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
});

test("does not start the cached source read while rendering is waiting for a request", async () => {
  const runtime = Promise.withResolvers<undefined>();
  connection.mockImplementationOnce(() => runtime.promise);
  read.mockResolvedValueOnce([]);
  const preview = getPublicBlueskyPost(uri);
  expect(read).not.toHaveBeenCalled();
  runtime.resolve();
  await expect(preview).resolves.toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});

test("successful missing posts retain the normal preview lifetime and guest policy", async () => {
  read.mockResolvedValue([]);
  expect(await getPublicBlueskyPost(uri)).toBeNull();
  expect(read).toHaveBeenCalledWith(
    [uri],
    undefined,
    "public-post-seo",
    false,
    true,
    false
  );
  expect(cacheLife).toHaveBeenCalledTimes(1);
  expect(cacheLife).toHaveBeenCalledWith({
    expire: 300,
    revalidate: 60,
    stale: 60,
  });
  expect(warn).not.toHaveBeenCalled();
});

test("an upstream outage can recover to a sanitized public preview on the next read", async () => {
  const post: ExternalPost = {
    author: {
      displayName: "Example author",
      handle: "example.bsky.social",
      id: "did:plc:example",
      labels: [],
      source: "bluesky",
      upstreamCounts: {},
      url: "https://bsky.app/profile/did:plc:example",
    },
    createdAt: "2026-11-07T10:00:00.000Z",
    id: uri,
    indexedAt: "2026-11-07T10:00:00.000Z",
    labels: [],
    languages: ["en"],
    media: [],
    networkRecommendationToken: "viewer-only-token",
    revision: "cid",
    segments: [{ text: "A public post." }],
    source: "bluesky",
    text: "A public post.",
    upstreamCounts: {},
    url: "https://bsky.app/profile/did:plc:example/post/123",
  };
  read.mockRejectedValueOnce(new Error("upstream_unavailable"));
  read.mockResolvedValueOnce([post]);
  expect(await getPublicBlueskyPost(uri)).toBeNull();
  const recovered = await getPublicBlueskyPost(uri);
  expect(recovered?.id).toBe(uri);
  expect(recovered?.networkRecommendationToken).toBeUndefined();
  expect(read).toHaveBeenCalledTimes(2);
  expect(cacheLife).toHaveBeenNthCalledWith(1, {
    expire: 2,
    revalidate: 0,
    stale: 0,
  });
  expect(cacheLife).toHaveBeenNthCalledWith(2, {
    expire: 300,
    revalidate: 60,
    stale: 60,
  });
});

test("pending safety verdicts stay withheld without logging a provider outage", async () => {
  read.mockRejectedValueOnce(
    new ProtocolGatewayError(503, "media_assessment_pending")
  );
  expect(await getPublicBlueskyPost(uri)).toBeNull();
  expect(cacheLife).toHaveBeenCalledWith({
    expire: 16,
    revalidate: 15,
    stale: 0,
  });
  expect(warn).not.toHaveBeenCalled();
});

test("a burst of previews leaves capacity for readers and releases slots on completion", async () => {
  const pending = Promise.withResolvers<ExternalPost[]>();
  read.mockImplementation(() => pending.promise);
  const previews = Array.from({ length: 4 }, (_, index) =>
    getPublicBlueskyPost(`${uri}${index}`)
  );
  await Promise.resolve();
  expect(await getPublicBlueskyPost(`${uri}extra`)).toBeNull();
  expect(read).toHaveBeenCalledTimes(4);
  pending.resolve([]);
  await Promise.all(previews);
  await getPublicBlueskyPost(uri);
  expect(read).toHaveBeenCalledTimes(5);
});

test("repeated gateway outages pause uncached crawler reads across posts", async () => {
  read.mockRejectedValue(
    new ProtocolGatewayError(503, "upstream_unavailable", 3)
  );
  for (const suffix of ["a", "b", "c", "d"]) {
    connection.mockClear();
    // oxlint-disable-next-line no-await-in-loop -- observe consecutive responses.
    await getPublicBlueskyPost(uri + suffix);
  }
  expect(read).toHaveBeenCalledTimes(3);
});
