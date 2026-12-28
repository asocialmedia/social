import { afterAll, afterEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  closeQueueConnections,
  getQueue,
  redis,
  externalMediaSafetyInput,
  releaseExternalMediaSafetyClaim,
  EXTERNAL_MEDIA_SAFETY_QUEUE,
  saveNetworkPreferences,
  setExternalFollow,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import { defaultNetworkPreferences } from "@asm/protocols/discovery";

import { disposableUsers } from "@/lib/test-support/disposable-users";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run protocol service tests with bun run test --integration."
  );
}
afterAll(async () => {
  await closeQueueConnections();
  await closePrisma();
  redis.disconnect();
});

mock.module("server-only", () => ({}));
let sessionReads = 0;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => {
    sessionReads += 1;
    return Promise.resolve(null);
  },
}));
const { readBlueskyProfileResource, readBlueskyPosts, readBlueskySearch } =
  await import("./service");
const originalFetch = globalThis.fetch;
const originalService = process.env.PROTOCOLS_SERVICE_URL;
const originalToken = process.env.PROTOCOLS_INTERNAL_TOKEN;
afterEach(() => {
  sessionReads = 0;
  globalThis.fetch = originalFetch;
  if (originalService === undefined) {
    delete process.env.PROTOCOLS_SERVICE_URL;
  } else {
    process.env.PROTOCOLS_SERVICE_URL = originalService;
  }
  if (originalToken === undefined) {
    delete process.env.PROTOCOLS_INTERNAL_TOKEN;
  } else {
    process.env.PROTOCOLS_INTERNAL_TOKEN = originalToken;
  }
});

test("public SSR post reads never consult viewer cookies or enable explicit media", async () => {
  process.env.PROTOCOLS_SERVICE_URL = "http://protocols.test";
  process.env.PROTOCOLS_INTERNAL_TOKEN = "test-fixture";
  globalThis.fetch = Object.assign(
    mock((input: string | URL | Request) => {
      const query = new URL(String(input)).searchParams;
      expect(query.has("explicit")).toBe(false);
      expect(query.get("presence")).toBe("1");
      return Promise.resolve(Response.json([]));
    }),
    { preconnect: originalFetch.preconnect }
  );
  expect(
    await readBlueskyPosts(
      ["at://did:plc:author/app.bsky.feed.post/example"],
      undefined,
      "seo-test",
      false,
      true,
      false
    )
  ).toEqual([]);
  expect(sessionReads).toBe(0);
});

test("people search keeps label choices independent of explicit content and public reads", async () => {
  process.env.PROTOCOLS_SERVICE_URL = "http://protocols.test";
  process.env.PROTOCOLS_INTERNAL_TOKEN = "test-fixture";
  const author = {
    displayName: "Artist",
    description: "Painting",
    handle: "artist.bsky.social",
    id: "did:plc:artist",
    labels: ["misleading"],
    source: "bluesky",
    upstreamCounts: { followers: 15 },
    url: "https://bsky.app/profile/did:plc:artist",
  };
  const requests: URLSearchParams[] = [];
  globalThis.fetch = Object.assign(
    mock((input: string | URL | Request) => {
      requests.push(new URL(String(input)).searchParams);
      return Promise.resolve(
        Response.json({
          profiles: [
            author,
            { ...author, labels: ["nsfw"] },
            { ...author, labels: ["!hide"] },
          ],
          posts: [],
          unavailable: [],
        })
      );
    }),
    { preconnect: originalFetch.preconnect }
  );
  const signal = AbortSignal.timeout(1000);
  const search = (misleading?: "show" | "warn" | "hide") =>
    readBlueskySearch(
      "artist",
      signal,
      "people",
      "user",
      false,
      { limit: 10 },
      misleading && { misleading }
    );
  const { profiles: shown } = await search("show");
  const { profiles: warning } = await search("warn");
  const { profiles: hidden } = await search("hide");
  const { profiles: guests } = await search();
  expect(shown).toEqual([author]);
  expect(warning).toHaveLength(1);
  expect(warning[0]?.displayName).toBe("Bluesky content warning");
  expect(warning[0]?.description).toBeUndefined();
  expect(hidden).toEqual([]);
  expect(guests).toEqual([]);
  expect(requests.map((query) => query.get("advisory"))).toEqual([
    "1",
    "1",
    null,
    null,
  ]);
  expect(requests.every((query) => !query.has("explicit"))).toBe(true);
  expect(sessionReads).toBe(0);
});

test("Following matches the original Bluesky name and bio but returns only the warning card", async () => {
  const { readExplorePeople } = await import("@/lib/users/explore-people");
  const users = disposableUsers("Following search");
  const viewerId = await users.create();
  const id = `did:web:${crypto.randomUUID()}.test`;
  const author = {
    displayName: "Hana Sato",
    description: "Watercolor painter",
    handle: "studio.bsky.social",
    id,
    labels: ["misleading"],
    source: "bluesky" as const,
    upstreamCounts: { followers: 15 },
    url: `https://bsky.app/profile/${id}`,
  };
  process.env.PROTOCOLS_SERVICE_URL = "http://protocols.test";
  process.env.PROTOCOLS_INTERNAL_TOKEN = "test-fixture";
  globalThis.fetch = Object.assign(
    mock(() => Promise.resolve(Response.json(author))),
    { preconnect: originalFetch.preconnect }
  );
  const search = (query: string) =>
    readExplorePeople({
      cursor: null,
      followingOnly: true,
      includeNewJoins: false,
      limit: 10,
      newOnly: false,
      query,
      requestId: "following-search",
      signal: AbortSignal.timeout(3000),
      source: "bluesky",
      viewerId,
    });
  try {
    await saveNetworkPreferences(
      viewerId,
      {
        ...defaultNetworkPreferences(),
        blueskyLabels: { misleading: "warn" },
      },
      0
    );
    await setExternalFollow(viewerId, id, true, author);
    const [name, bio, placeholder] = await Promise.all([
      search("sato"),
      search("watercolor"),
      search("content warning"),
    ]);
    for (const result of [name, bio]) {
      expect(result.response.items).toMatchObject([
        {
          id,
          displayName: "Bluesky content warning",
          bio: null,
          followers: 0,
        },
      ]);
    }
    expect(placeholder.response.items).toEqual([]);
  } finally {
    await setExternalFollow(viewerId, id, false);
    await users.clean();
  }
});

test.each(["profile", "author-feed"] as const)(
  "%s preserves the source cooldown so automatic recovery waits until it can succeed",
  async (kind) => {
    process.env.PROTOCOLS_SERVICE_URL = "http://protocols.test";
    process.env.PROTOCOLS_INTERNAL_TOKEN = "test-fixture";
    Object.defineProperty(globalThis, "fetch", {
      configurable: true,
      value: mock(() =>
        Promise.resolve(
          Response.json(
            { error: "capacity" },
            {
              headers: { "retry-after": "4" },
              status: 503,
            }
          )
        )
      ),
      writable: true,
    });
    await expect(
      readBlueskyProfileResource(
        kind,
        new URLSearchParams({ actor: "bsky.app" }),
        AbortSignal.timeout(1000),
        "test",
        false
      )
    ).rejects.toMatchObject({
      code: "profile_capacity",
      retryAfter: 4,
      status: 503,
    });
  }
);

test("withheld media is retryable and confirmed source absence remains empty", async () => {
  process.env.PROTOCOLS_SERVICE_URL = "http://protocols.test";
  process.env.PROTOCOLS_INTERNAL_TOKEN = "test-fixture";
  const uri = "at://did:plc:author/app.bsky.feed.post/example";
  const post: ExternalPost = {
    author: {
      displayName: "Author",
      handle: "author.bsky.social",
      id: "did:plc:author",
      labels: [],
      source: "bluesky",
      upstreamCounts: {},
      url: "https://bsky.app/profile/did:plc:author",
    },
    createdAt: "2026-10-16T10:00:00.000Z",
    id: uri,
    indexedAt: "2026-10-16T10:00:00.000Z",
    labels: [],
    languages: ["en"],
    media: [
      {
        alt: "",
        type: "image",
        url: `https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:author/${crypto.randomUUID()}`,
      },
    ],
    revision: "cid",
    segments: [{ text: "Existing original" }],
    source: "bluesky",
    text: "Existing original",
    upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
    url: "https://bsky.app/profile/did:plc:author/post/example",
  };
  let present = true;
  globalThis.fetch = Object.assign(
    mock((url: string | URL | Request) => {
      expect(new URL(String(url)).searchParams.get("presence")).toBe("1");
      return Promise.resolve(Response.json(present ? [post] : []));
    }),
    { preconnect: originalFetch.preconnect }
  );
  const assessment = externalMediaSafetyInput(post);
  const queue = getQueue(EXTERNAL_MEDIA_SAFETY_QUEUE);
  const jobId = assessment.key.split(":").at(-1) ?? "";
  try {
    await expect(
      readBlueskyPosts([uri], undefined, "test", false, true)
    ).rejects.toMatchObject({ code: "media_assessment_pending", status: 503 });
    expect(await queue.getJob(jobId)).toBeDefined();
    present = false;
    expect(
      await readBlueskyPosts([uri], undefined, "test", false, true)
    ).toEqual([]);
  } finally {
    const job = await queue.getJob(jobId);
    if (job) {
      await releaseExternalMediaSafetyClaim(job.data);
      await job.remove();
    }
    await redis.del(assessment.key, `${assessment.key}:queued`);
  }
});
