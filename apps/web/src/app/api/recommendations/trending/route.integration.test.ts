import { afterAll, afterEach, expect, mock, test } from "bun:test";

import {
  closePrisma,
  consumeRateLimit,
  prisma,
  redis,
  saveNetworkPreferences,
} from "@asm/db";
import { defaultNetworkPreferences } from "@asm/protocols/discovery";

import { discoveryTopics } from "@/lib/protocols/recommendations";
import {
  networkFeedContext,
  networkRegionalLocale,
} from "@/lib/recommendations/network-context";

// Service-backed coverage for GET recommendations trending.
// Unit keeps interest-merge and topic-filter pure logic. This file proves the
// route against real PG context, real Redis cache/rate-limit, and a stubbed
// Bluesky fetch (external boundary) with unique guest IPs.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run recommendations trending integration tests with bun run test --integration."
  );
}

const runId = crypto.randomUUID().slice(0, 8);

const originalFetch = globalThis.fetch;

let viewer: string | null = null;

mock.module("server-only", () => ({}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");

function stubFetch(): void {
  globalThis.fetch = Object.assign(
    () => Promise.resolve(Response.json({ topics: [] })),
    { preconnect: originalFetch.preconnect }
  );
}

function call(ip: string, query = ""): Promise<Response> {
  return GET(
    new Request(`http://localhost/api/recommendations/trending${query}`, {
      headers: { "cf-connecting-ip": ip },
    })
  );
}

afterEach(async () => {
  globalThis.fetch = originalFetch;
  viewer = null;
  const keys = await redis.keys("ratelimit:sidebar-trending:*");
  const ours = keys.filter((key) => key.includes(runId));
  if (ours.length > 0) {
    await redis.del(...ours);
  }
});

afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("serves a trending page for a guest with stubbed upstream", async () => {
  stubFetch();
  const response = await call("198.51.100.7");
  expect(response.status).toBe(200);
  const body = (await response.json()) as { items?: unknown[] };
  expect(body.items).toBeDefined();
});

test("429s a saturated account from real Redis", async () => {
  stubFetch();
  viewer = `trending-${runId}-${crypto.randomUUID().slice(0, 6)}`;
  for (let i = 0; i < 30; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential fills keep the fixed-window count exact
    await consumeRateLimit({
      bucket: "sidebar-trending",
      identifier: viewer,
      limit: 30,
      windowSeconds: 60,
    });
  }
  const response = await call("198.51.100.7");
  expect(response.status).toBe(429);
});

test("uses popular posts from the Redis head for the selected persisted profile", async () => {
  stubFetch();
  const id = `trending-${runId}-${crypto.randomUUID()}`;
  const profileId = crypto.randomUUID();
  const { discoveryCacheKey, saveDiscoveryHead } =
    await import("@/lib/protocols/discovery-cache");
  await prisma.orm.public.Users.create({
    displayName: "Trending fixture",
    id,
    username: id,
  });
  const keys: string[] = [];
  try {
    await saveNetworkPreferences(
      id,
      {
        ...defaultNetworkPreferences(),
        profiles: [
          { id: "default", interests: ["gardening"], name: "Default" },
          { id: profileId, interests: ["astronomy"], name: "Astronomy" },
        ],
      },
      0
    );
    const profiles = [
      ["default", "gardening"],
      [profileId, "astronomy"],
    ] as const;
    await Promise.all(
      profiles.map(async ([selected, interest]) => {
        const context = await networkFeedContext(id, selected);
        const topics = discoveryTopics(
          context.profile,
          context.selected.interests,
          context.topicScope
        );
        const key = discoveryCacheKey(
          "personalized",
          networkRegionalLocale(context, "en"),
          topics
        );
        keys.push(key);
        const timestamp = new Date().toISOString();
        const uri = `at://did:plc:trending/app.bsky.feed.post/${interest}`;
        await saveDiscoveryHead(key, {
          cursor: null,
          items: [
            {
              author: {
                displayName: "Science",
                handle: "science.test",
                id: "did:plc:trending",
                labels: [],
                source: "bluesky",
                upstreamCounts: {},
                url: "https://bsky.app/profile/science.test",
              },
              createdAt: timestamp,
              id: uri,
              indexedAt: timestamp,
              labels: [],
              languages: ["en"],
              media: [],
              revision: "fixture",
              segments: [{ text: interest }],
              source: "bluesky",
              text: `${interest} projects from this week`,
              upstreamCounts: {
                likes: 200,
                quotes: 0,
                replies: 0,
                reposts: 10,
              },
              url: `https://bsky.app/profile/science.test/post/${interest}`,
            },
          ],
          partial: false,
        });
      })
    );
    viewer = id;
    const response = await call("198.51.100.7", `?profile=${profileId}`);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.items).toContainEqual(
      expect.objectContaining({ topic: "astronomy", type: "bluesky_topic" })
    );
    expect(body.items).not.toContainEqual(
      expect.objectContaining({ topic: "gardening" })
    );
  } finally {
    if (keys.length) {
      await redis.del(...keys);
    }
    await prisma.orm.public.Users.where({ id }).deleteAndCount();
  }
});
