import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import {
  cacheRedis,
  closePrisma,
  closeQueueConnections,
  EXTERNAL_MEDIA_SAFETY_QUEUE,
  externalMediaSafetyInput,
  mutateExternalPost,
  prisma,
  getQueue,
  recordPromotionObservations,
  recordSharedTopicRelations,
  recordNetworkSignal,
  readNetworkPreferences,
  redis,
  releaseExternalMediaSafetyClaim,
  saveNetworkPreferences,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import { mastodonPeerKey, mastodonSubjectKey } from "@asm/protocols/contracts";
import {
  defaultNetworkPreferences,
  DISCOVERY_WATCH_CHANNEL,
  discoveryTopicsSchema,
  feedAuthorityKeys,
  matchesAvoidedTopic,
  mastodonAttachmentPath,
  mastodonInventoryKey,
  mastodonInventoryFor,
  mastodonDiscoveryInstances,
  mastodonOriginLimit,
  mastodonPostSchema,
  mixedExternalPostSchema,
} from "@asm/protocols/discovery";
import type {
  DiscoveryContent,
  DiscoveryMode,
  DiscoveryPage,
} from "@asm/protocols/discovery";

import {
  discoveryCacheKey,
  saveDiscoveryHead,
} from "@/lib/protocols/discovery-cache";
import { discoveryTopics } from "@/lib/protocols/recommendations";
import type { readBlueskyDiscovery } from "@/lib/protocols/service";
import { recordTrendGrowth } from "@/lib/protocols/trend-growth";
import {
  approvedDiscoveryReader,
  composeDiscoveryPage,
  discoveryApprovalKey,
  discoveryTrial,
} from "@/lib/recommendations/discovery-trial";
import { networkFeedContext } from "@/lib/recommendations/network-context";
import { verifyNetworkObservation } from "@/lib/recommendations/network-observation";
import {
  recordServedIds,
  servedSetKey,
} from "@/lib/recommendations/served-set";
import { setAdultBirthday } from "@/lib/test-support/adult-viewer";
import { disposableUsers } from "@/lib/test-support/disposable-users";
import { protocolRequestHeaders } from "@/lib/test-support/protocol-request-headers";

const users = disposableUsers("Bluesky discovery policy");
let viewerId: string;
let session: { user: { id: string } } | null;
let preferences: ReturnType<typeof defaultNetworkPreferences>;
let upstream: DiscoveryPage;
let healthChanged = false;
const politicsProfile = crypto.randomUUID();
const publications: string[] = [];
const keys = new Set<string>();
const trackedSafety = new Set<string>();
const safetyQueue = getQueue(EXTERNAL_MEDIA_SAFETY_QUEUE);
let subscriber: ReturnType<typeof redis.duplicate>;

const read = mock((..._args: Parameters<typeof readBlueskyDiscovery>) =>
  Promise.resolve(upstream)
);
mock.module("server-only", () => ({}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => Promise.resolve(session),
}));
mock.module("@/lib/protocols/service", () => ({
  readBlueskyDiscovery: read,
  readBlueskySearch: () =>
    Promise.resolve({ posts: upstream.items, profiles: [], unavailable: [] }),
  readBlueskyPosts: () => Promise.resolve([]),
  readBlueskyProfileResource: () =>
    Promise.resolve({ cursor: null, items: [] }),
}));
const nextServer = await import("next/server");
mock.module("next/server", () => ({ ...nextServer, after: () => {} }));

const coverage: Record<string, unknown>[] = [];
const telemetry = await import("@/lib/otel");
mock.module("@/lib/otel", () => ({
  ...telemetry,
  getWebLogger: () => ({
    info: (fields: Record<string, unknown>) => {
      if (fields.event === "feed.discovery.coverage") {
        coverage.push(fields);
      }
    },
    warn: () => {},
    error: () => {},
    debug: () => {},
  }),
}));
const { GET } = await import("./route");
const { ProtocolGatewayError } = await import("@/lib/protocols/gateway");

async function syncPreferences() {
  await setAdultBirthday(viewerId);
  const current = await readNetworkPreferences(viewerId);
  await saveNetworkPreferences(viewerId, preferences, current.revision);
}

async function cacheKey(
  mode: DiscoveryMode,
  content: DiscoveryContent = "all"
) {
  const context = await networkFeedContext(session?.user.id);
  const topics = discoveryTopics(
    context.profile,
    context.selected.interests,
    context.topicScope
  ).filter(
    (topic) =>
      !matchesAvoidedTopic(topic, [topic], context.preferences.avoidedTopics)
  );
  const cache = discoveryCacheKey(
    mode,
    "en",
    topics,
    Boolean(session && context.preferences.showExplicitContent),
    content
  );
  keys.add(cache);
  return cache;
}

async function seedHead(
  mode: DiscoveryMode,
  page: DiscoveryPage,
  content: DiscoveryContent = "all"
) {
  const cache = await cacheKey(mode, content);
  await saveDiscoveryHead(cache, page);
  return cache;
}

async function markSafe(item: ExternalPost) {
  const { key } = externalMediaSafetyInput(item);
  trackedSafety.add(key);
  await redis.set(key, "safe", "EX", 60);
}

async function reportThrottledHealth() {
  healthChanged = true;
  const observedAt = Date.now();
  await redis.mset(
    feedAuthorityKeys.protocols,
    JSON.stringify({
      eligiblePostAt: observedAt,
      inventoryCount: 10,
      observedAt,
      readyWorkers: 1,
      streamConnected: true,
      streamEnabled: true,
      streamEventAt: observedAt,
      streamSourceAt: observedAt,
      upstream: { failed: 0, limited: 3, succeeded: 0 },
    }),
    feedAuthorityKeys.media,
    JSON.stringify({
      classifier: "busy",
      classifierQueued: 100,
      enrichmentOldestMs: 0,
      observedAt,
      safetyOldestMs: 0,
      safetyWaiting: 10,
    })
  );
}

async function awaitWatch() {
  const deadline = Date.now() + 1000;
  while (publications.length === 0 && Date.now() < deadline) {
    // oxlint-disable-next-line no-await-in-loop -- allow the real subscriber to deliver its event
    await Bun.sleep(10);
  }
  expect(publications.length).toBeGreaterThan(0);
}

function post(id: string, text: string, video = false): ExternalPost {
  const authorId = `did:plc:${viewerId.replaceAll("-", "")}`;
  return {
    author: {
      displayName: "Fixture",
      handle: "fixture.test",
      id: authorId,
      labels: [],
      source: "bluesky",
      upstreamCounts: {},
      url: `https://bsky.app/profile/${authorId}`,
    },
    createdAt: new Date(Date.now() - 60_000).toISOString(),
    id: `at://${authorId}/app.bsky.feed.post/${id}`,
    indexedAt: new Date(Date.now() - 60_000).toISOString(),
    labels: [],
    languages: ["en"],
    media: video
      ? [
          {
            alt: "",
            type: "video",
            url: `https://video.example/${authorId}/${id}.m3u8`,
          },
        ]
      : [],
    revision: "revision",
    segments: [{ text }],
    source: "bluesky",
    text,
    upstreamCounts: {
      likes: id === "politics" ? 10_000_000 : 50,
      quotes: 0,
      replies: 0,
      reposts: 0,
    },
    url: `https://bsky.app/profile/${authorId}/post/${id}`,
  };
}

beforeEach(async () => {
  viewerId = await users.create();
  session = { user: { id: viewerId } };
  preferences = {
    ...defaultNetworkPreferences(),
    language: "all",
    profiles: [
      {
        id: "default",
        interests: ["software", "web development", "tech"],
        name: "Dev",
      },
      { id: politicsProfile, interests: ["politics"], name: "Politics" },
    ],
  };
  await syncPreferences();
  upstream = {
    cursor: crypto.randomUUID(),
    items: [
      post("politics", "Election news and world politics", true),
      post("software", "TypeScript and React hooks software tutorial"),
      post(
        "software-video",
        "Next.js server components software tutorial",
        true
      ),
    ],
    partial: false,
  };
  await Promise.all(
    upstream.items.filter((entry) => entry.media.length).map(markSafe)
  );
  publications.length = 0;
  subscriber = redis.duplicate();
  subscriber.on("message", (_channel, payload: string) =>
    publications.push(payload)
  );
  await subscriber.subscribe(DISCOVERY_WATCH_CHANNEL);
  read.mockClear();
});

const originalMastodonReads = process.env.ASM_MASTODON_READS;
afterEach(async () => {
  if (originalMastodonReads === undefined) {
    delete process.env.ASM_MASTODON_READS;
  } else {
    process.env.ASM_MASTODON_READS = originalMastodonReads;
  }
  subscriber.disconnect();
  for (const args of read.mock.calls) {
    const key = discoveryCacheKey(
      args[0],
      args[4] ?? "en",
      args[5] ?? [],
      args[6],
      args[7]
    );
    keys.add(
      key + (args[9] ? ":advisory" : "") + (args[10] ? ":expanded" : "")
    );
  }
  if (keys.size) {
    await redis.del(...keys);
    keys.clear();
  }
  await Promise.all(
    [...trackedSafety].map(async (key) => {
      const job = await safetyQueue.getJob(key.split(":").at(-1) ?? "");
      if (job) {
        await releaseExternalMediaSafetyClaim(job.data);
        await job.remove();
      }
      await redis.del(key, `${key}:queued`);
    })
  );
  trackedSafety.clear();
  await users.clean();
  if (healthChanged) {
    await redis.del(feedAuthorityKeys.protocols, feedAuthorityKeys.media);
    // The authority reader caches the health snapshot for three seconds.
    await Bun.sleep(3100);
    healthChanged = false;
  }
});

afterAll(async () => {
  await closeQueueConnections();
  redis.disconnect();
  await closePrisma();
});

test("mixed heads still serve relevant inventory while upstream requests are rate limited", async () => {
  await reportThrottledHealth();
  read.mockClear();
  const mixed = await GET(
    new Request(
      "http://localhost/api/protocols/bluesky/discover?mode=personalized&mixed=1"
    )
  );
  const mixedHead = await mixed.json();
  expect(mixedHead.items.length).toBeGreaterThan(0);
  expect(mixedHead.sourceStatus).toBeUndefined();
  expect(read.mock.calls[0]?.at(-1)).toBe(true);
  const explicit = await GET(
    new Request(
      "http://localhost/api/protocols/bluesky/discover?mode=personalized"
    )
  );
  const head = await explicit.json();
  expect(head.items.length).toBeGreaterThan(0);
  expect(head.sourceStatus).toBeUndefined();
  expect(read).toHaveBeenCalledTimes(1);
  expect(await redis.get(await cacheKey("personalized"))).toBeString();
});

test("a throttled mixed refresh reuses matching cached candidates and reads safety verdicts without queueing", async () => {
  const pending = post("safety-pending", "Software tutorial", true);
  await seedHead("personalized", {
    ...upstream,
    items: [...upstream.items, pending],
  });
  trackedSafety.add(externalMediaSafetyInput(pending).key);
  const expected = upstream.items;
  upstream = { cursor: null, items: [], partial: true };
  await reportThrottledHealth();
  read.mockClear();
  const result = await GET(
    new Request(
      "http://localhost/api/protocols/bluesky/discover?mode=personalized&mixed=1&refresh=1"
    )
  );
  const head = await result.json();
  expect(head.items.map((item: ExternalPost) => item.id)).toContain(
    expected[1]?.id
  );
  expect(head.items.map((item: ExternalPost) => item.id)).not.toContain(
    expected[0]?.id
  );
  expect(head.cursor).toBeNull();
  expect(head.sourceStatus.reason).toBe("rate_limited");
  expect(read.mock.calls[0]?.at(-1)).toBe(true);
  const pendingKey = externalMediaSafetyInput(pending).key;
  const queued = await safetyQueue.getJob(pendingKey.split(":").at(-1) ?? "");
  expect(queued).toBeUndefined();
  expect(head.items.map((item: ExternalPost) => item.id)).not.toContain(
    pending.id
  );
});

test("a public caption candidate is local, revision fenced and subject to the viewer's content rules", async () => {
  const { captionKey } = await import("@/lib/protocols/caption-catalog");
  const prefix = "asm:protocols:{inventory:v2}";
  const entry = post("unusual", "Inside the new optimizing compiler");
  const updated = post("updated", "How I profiled the renderer");
  const suppressed = post("sponsored", "Shop now for a new computer");
  const rows = [entry, updated, suppressed];
  const at = Date.now();
  try {
    await Promise.all(
      rows.map(async (row) => {
        await redis.zadd(`${prefix}:time`, at, row.id);
        await redis.hset(`${prefix}:posts`, row.id, JSON.stringify(row));
      })
    );
    await redis.set(
      captionKey,
      JSON.stringify({
        at,
        edges: [],
        rows: rows.map((row) => ({
          id: row.id,
          revision: row.id === updated.id ? "old" : row.revision,
          video: false,
          labels: [["software", 0.87]],
        })),
      }),
      "EX",
      60
    );
    const url =
      "http://localhost/api/protocols/bluesky/discover?mode=personalized";
    const response = await GET(new Request(url));
    const page: DiscoveryPage = await response.json();
    expect(
      page.items.find((row) => row.id === entry.id)?.discoveryContext?.level
    ).toBe(1);
    expect(
      page.items.some((row) => [updated.id, suppressed.id].includes(row.id))
    ).toBe(false);
    const chronological = await GET(
      new Request(url.replace("personalized", "latest"))
    );
    const latest: DiscoveryPage = await chronological.json();
    expect(latest.items.some((row) => row.id === entry.id)).toBe(false);
    preferences.profiles = preferences.profiles.map((option) =>
      option.id === "default" ? { ...option, exploration: "focused" } : option
    );
    await syncPreferences();
    const strict = await GET(new Request(url));
    const direct: DiscoveryPage = await strict.json();
    expect(direct.items.some((row) => row.id === entry.id)).toBe(false);
    preferences.profiles = preferences.profiles.map((option) => ({
      ...option,
      exploration: "adaptive",
    }));
    await syncPreferences();
    await redis.hset(`${prefix}:invalidated`, entry.author.id, Date.now());
    const revalidated = await GET(new Request(url));
    const next: DiscoveryPage = await revalidated.json();
    expect(next.items.some((row) => row.id === entry.id)).toBe(false);
  } finally {
    await redis.del(captionKey);
    await redis.hdel(`${prefix}:invalidated`, entry.author.id);
    await redis.zrem(`${prefix}:time`, ...rows.map((row) => row.id));
    await redis.hdel(`${prefix}:posts`, ...rows.map((row) => row.id));
  }
});

test("mixed reads surface a fresh rate limit with its Retry-After before shared health catches up", async () => {
  read.mockRejectedValueOnce(
    new ProtocolGatewayError(429, "upstream_unavailable", 60)
  );
  const startedAt = Date.now();
  const response = await GET(
    new Request(
      "http://localhost/api/protocols/bluesky/discover?mode=personalized&mixed=1"
    )
  );
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body.items).toEqual([]);
  expect(body.sourceStatus.reason).toBe("rate_limited");
  expect(body.sourceStatus.retryAt).toBeGreaterThanOrEqual(startedAt + 60_000);
});

test("a mixed cold read has a foreground deadline when its provider stalls", async () => {
  read.mockReturnValueOnce(Promise.withResolvers<DiscoveryPage>().promise);
  const response = await GET(
    new Request(
      "http://localhost/api/protocols/bluesky/discover?mode=personalized&mixed=1"
    )
  );
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body.items).toEqual([]);
  expect(body.sourceStatus.reason).toBe("upstream_unavailable");
});

test("all five discovery modes enforce chosen interests before popularity and learned-topic ranking", async () => {
  await Promise.all(
    [
      ["personalized", "all"],
      ["latest", "all"],
      ["trending", "all"],
      ["personalized", "video"],
      ["latest", "video"],
    ].map(async ([mode, content]) => {
      const response = await GET(
        new Request(
          `http://localhost/api/protocols/bluesky/discover?mode=${mode}&content=${content}`
        )
      );
      const page: DiscoveryPage = await response.json();
      expect(response.status).toBe(200);
      expect(page.items.map((entry) => entry.id).toSorted()).toEqual(
        upstream.items
          .filter(
            (entry) =>
              !entry.text.includes("politics") &&
              (content !== "video" || entry.media.length > 0)
          )
          .map((entry) => entry.id)
          .toSorted()
      );
      expect(page.cursor).toBe(upstream.cursor);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    })
  );
  await awaitWatch();
  for (const publication of publications) {
    expect(
      discoveryTopicsSchema.parse(JSON.parse(publication).topics)
    ).not.toContain("politics");
  }
});

test("primary interest labels are valid for protocol reads and event watches", async () => {
  const response = await GET(
    new Request(
      "http://localhost/api/protocols/bluesky/discover?mode=trending&content=all&profile=default&locale=en-IN"
    )
  );
  expect(response.status).toBe(200);
  const topics = ["software", "web development", "tech"];
  expect(read).toHaveBeenCalledWith(
    "trending",
    undefined,
    expect.any(AbortSignal),
    expect.any(String),
    "en-IN",
    topics,
    false,
    "all"
  );
  await awaitWatch();
  expect(publications.length).toBeGreaterThanOrEqual(1);
  const watch: { topics: string[] } = JSON.parse(publications[0] ?? "{}");
  expect(discoveryTopicsSchema.parse(watch.topics)).toEqual(topics);
});

test("cached heads are filtered against the selected profile and its current exclusions", async () => {
  preferences.avoidedTopics = ["typescript"];
  await syncPreferences();
  const firstKey = await seedHead("trending", upstream);
  const response = await GET(
    new Request("http://localhost/api/protocols/bluesky/discover?mode=trending")
  );
  const page: DiscoveryPage = await response.json();
  expect(response.status).toBe(200);
  expect(page.items.map((entry) => entry.id)).toEqual([upstream.items[2]?.id]);
  expect(read).not.toHaveBeenCalled();

  preferences.activeProfileId = politicsProfile;
  await syncPreferences();
  const secondKey = await seedHead("trending", upstream);
  const switched = await GET(
    new Request("http://localhost/api/protocols/bluesky/discover?mode=trending")
  );
  const politicalPage: DiscoveryPage = await switched.json();
  expect(politicalPage.items.map((entry) => entry.id)).toEqual([
    upstream.items[0]?.id,
  ]);
  expect(firstKey).not.toBe(secondKey);
  expect(read).not.toHaveBeenCalled();
});

test("an unmatched profile preserves continuation without filling a page with unrelated posts", async () => {
  preferences.profiles = [
    { id: "default", interests: ["violin restoration"], name: "Unmatched" },
  ];
  await syncPreferences();
  const cursor = crypto.randomUUID();
  const response = await GET(
    new Request(
      `http://localhost/api/protocols/bluesky/discover?mode=latest&cursor=${cursor}`
    )
  );
  const page: DiscoveryPage = await response.json();
  expect(response.status).toBe(200);
  expect(page.items).toEqual([]);
  expect(page.cursor).toBe(upstream.cursor);
  expect(read).toHaveBeenCalled();
  const key = await cacheKey("latest");
  expect(await redis.get(key)).toBeNull();
});

test("an explicit requested profile controls eligibility and guests can still browse", async () => {
  const response = await GET(
    new Request(
      `http://localhost/api/protocols/bluesky/discover?profile=${politicsProfile}`
    )
  );
  const page: DiscoveryPage = await response.json();

  expect(page.items.map((entry) => entry.id)).toEqual([upstream.items[0]?.id]);

  session = null;
  const guest = await GET(
    new Request("http://localhost/api/protocols/bluesky/discover")
  );
  const guestPage: DiscoveryPage = await guest.json();
  expect(guest.status).toBe(200);
  expect(guestPage.items).toHaveLength(3);
  expect(
    guestPage.items.every((entry) => !entry.networkRecommendationToken)
  ).toBe(true);
});

test("quiet external posts cannot qualify for trending discovery", async () => {
  upstream.items = [
    {
      ...post("quiet", "TypeScript software tutorial"),
      upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
    },
    {
      ...post("engaged", "TypeScript software tutorial"),
      upstreamCounts: { likes: 25, quotes: 0, replies: 0, reposts: 0 },
    },
  ];
  const response = await GET(
    new Request("http://localhost/api/protocols/bluesky/discover?mode=trending")
  );
  const page: DiscoveryPage = await response.json();
  expect(page.items.map((entry) => entry.id)).toEqual([upstream.items[1]?.id]);
});

test("Trending includes recently verified rising posts only for signed-in readers", async () => {
  const now = Date.now();
  const early = {
    ...post("early", "Software release timeline and notes"),
    countersObservedAt: now,
    upstreamCounts: { likes: 3, replies: 0, quotes: 0, reposts: 1 },
  };
  upstream.items = [
    early,
    {
      ...post("stalled", "Software conference"),
      createdAt: new Date(now - 4 * 3_600_000).toISOString(),
      upstreamCounts: early.upstreamCounts,
      countersObservedAt: now,
    },
  ];
  const endpoint =
    "http://localhost/api/protocols/bluesky/discover?mode=trending";
  const trendIds = async () => {
    const response = await GET(new Request(endpoint));
    const page: DiscoveryPage = await response.json();
    return page.items.map((item) => item.id);
  };
  expect(await trendIds()).toEqual([early.id]);
  session = null;
  expect(await trendIds()).toEqual([]);
});

test("Trending can prioritize observed growth over a larger lifetime total on a cached page", async () => {
  const now = Date.now();
  const rising = post("rising-software", "Software release notes");
  const plateau = {
    ...post("steady-software", "Software developer conference"),
    createdAt: rising.createdAt,
    upstreamCounts: { ...rising.upstreamCounts, likes: 52 },
  };
  await seedHead("trending", {
    cursor: null,
    items: [plateau, rising],
    partial: false,
  });
  await recordTrendGrowth(cacheRedis, [
    {
      ...rising,
      countersObservedAt: now - 360_000,
      upstreamCounts: { ...rising.upstreamCounts, likes: 10 },
    },
  ]);
  await recordTrendGrowth(cacheRedis, [
    { ...rising, countersObservedAt: now - 60_000 },
  ]);
  const response = await GET(
    new Request(
      "http://localhost/api/protocols/bluesky/discover?mode=trending",
      { headers: protocolRequestHeaders() }
    )
  );
  const result: DiscoveryPage = await response.json();
  expect(result.items.map((entry) => entry.id)).toEqual([
    rising.id,
    plateau.id,
  ]);
  expect(read).not.toHaveBeenCalled();
});

test("a signed-in cold-start Latest page includes quiet posts in scope, unlike Trending", async () => {
  const headers = protocolRequestHeaders();
  const fresh = {
    ...post("fresh", "A software walkthrough for first-time developers"),
    createdAt: new Date(Date.now() - 10_000).toISOString(),
    upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
  };
  const active = post("active", "Software security conference highlights");
  upstream.items = [active, fresh, post("off-topic", "Elections and politics")];
  const [latest, trending] = await Promise.all(
    ["latest", "trending"].map(async (mode) => {
      const response = await GET(
        new Request(
          `http://localhost/api/protocols/bluesky/discover?mode=${mode}`,
          { headers }
        )
      );
      const result: DiscoveryPage = await response.json();
      return result.items.map((entry) => entry.id);
    })
  );
  expect(latest).toEqual([fresh.id, active.id]);
  expect(trending).toEqual([active.id]);
});

test("late promotion decisions and cold service pitches are removed from cached heads and live continuations", async () => {
  const headers = protocolRequestHeaders();
  const late = post(
    "late",
    "Software services. Contact us today! https://example.test"
  );
  const pitch = {
    ...post("pitch", "We build custom software platforms for businesses."),
    externalLink: {
      description: "",
      title: "Software development company",
      url: "https://studio.example",
    },
  };
  const clean = post("clean", "An introduction to software testing");
  upstream.items = [late, pitch, clean];
  await seedHead("personalized", upstream);
  await recordPromotionObservations([
    {
      post: late,
      model: {
        commercial: 0.99,
        solicitation: 0.99,
        editorial: 0.01,
        creative: 0.01,
      },
    },
  ]);
  const fetchPage = async (query: string) => {
    const response = await GET(
      new Request(`http://localhost/api/protocols/bluesky/discover?${query}`, {
        headers,
      })
    );
    const page: DiscoveryPage = await response.json();
    expect(response.status).toBe(200);
    expect(page.items.map((entry) => entry.id)).toEqual([clean.id]);
    expect(page.cursor).toBe(upstream.cursor);
  };
  await fetchPage("mode=personalized");
  expect(read).not.toHaveBeenCalled();
  await fetchPage(`mode=latest&cursor=${crypto.randomUUID()}`);
  expect(read).toHaveBeenCalledTimes(1);
});

test("Explore gates discovery by the active interests and exclusions", async () => {
  preferences.avoidedTopics = ["politics"];
  await syncPreferences();
  upstream.items = [
    post("related", "TypeScript software engineering"),
    post("broad", "Cats playing"),
    post("blocked", "Politics news"),
  ];
  const response = await GET(
    new Request(
      "http://localhost/api/protocols/bluesky/discover?mode=personalized&surface=explore"
    )
  );
  const page: DiscoveryPage = await response.json();
  expect(response.status).toBe(200);
  expect(page.items.map((entry) => entry.id)).toEqual([upstream.items[0]?.id]);
  await awaitWatch();
  const watch: { topics: string[] } = JSON.parse(publications[0] ?? "{}");
  expect(watch.topics).toContain("software");
  expect(watch.topics).not.toContain("automattic");
});

test("guests cannot request explicit snapshots and every discovery surface enforces an engagement floor", async () => {
  session = null;
  const clean = post("engaged", "A useful programming demonstration", true);
  const adult = {
    ...post("adult", "Preview", true),
    author: { ...clean.author, description: "18+ NSFW creator" },
  };
  const quiet = {
    ...post("quiet", "Unreviewed random text", true),
    upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
  };
  const quoted = {
    ...post("quoted", "Look at this", true),
    quote: { ...clean, labels: ["porn"] },
  };
  await markSafe(clean);
  for (const mode of ["latest", "personalized", "trending"] as const) {
    // oxlint-disable-next-line no-await-in-loop -- seed each exact guest scope before reading it
    await seedHead(
      mode,
      { cursor: null, items: [clean, adult, quiet, quoted], partial: false },
      "video"
    );
    for (const surface of ["home", "explore"]) {
      // oxlint-disable-next-line no-await-in-loop -- compare each public surface against the same hostile cached candidates.
      const response = await GET(
        new Request(
          `http://localhost/api/protocols/bluesky/discover?mode=${mode}&surface=${surface}&content=video&explicit=1`
        )
      );
      // oxlint-disable-next-line no-await-in-loop -- assert the response before changing request scope.
      const page = await response.json();
      expect(response.status).toBe(200);
      expect(page.items.map((entry: { id: string }) => entry.id)).toEqual([
        clean.id,
      ]);
    }
  }
});

test("adult opt-in permits labeled media while avoid topics remain enforced", async () => {
  preferences = {
    ...preferences,
    avoidedTopics: ["furry"],
    showExplicitContent: true,
  };
  const adult = {
    ...post("opted", "Software tutorial", true),
    labels: ["porn"],
  };
  const excludedAdult = {
    ...post("avoided", "Software furry tutorial", true),
    labels: ["porn"],
  };
  await syncPreferences();
  await seedHead("personalized", {
    cursor: null,
    items: [adult, excludedAdult],
    partial: false,
  });
  const response = await GET(
    new Request(
      "http://localhost/api/protocols/bluesky/discover?mode=personalized"
    )
  );
  const page = await response.json();
  expect(page.items.map((entry: { id: string }) => entry.id)).toEqual([
    adult.id,
  ]);
  expect(
    await safetyQueue.getJob(
      externalMediaSafetyInput(adult).key.split(":").at(-1) ?? ""
    )
  ).toBeUndefined();
});

test("off-topic candidates are removed before visual safety admission", async () => {
  const [offTopic, , onTopic] = upstream.items;
  if (!offTopic || !onTopic) {
    throw new Error("Missing safety admission fixtures");
  }
  const offTopicKey = externalMediaSafetyInput(offTopic).key;
  const onTopicKey = externalMediaSafetyInput(onTopic).key;
  await redis.del(offTopicKey, onTopicKey);
  const response = await GET(
    new Request(
      "http://localhost/api/protocols/bluesky/discover?mode=personalized&content=all"
    )
  );
  expect(response.status).toBe(200);
  expect(
    await safetyQueue.getJob(onTopicKey.split(":").at(-1) ?? "")
  ).toBeDefined();
  expect(
    await safetyQueue.getJob(offTopicKey.split(":").at(-1) ?? "")
  ).toBeUndefined();
});

test("a personalized head rotates recently served posts without dropping the fallback", async () => {
  const first = post("first", "Software compiler tutorial");
  const second = post("second", "Software database tutorial");
  second.createdAt = first.createdAt;
  upstream.items = [first, second];
  const surface = "bluesky:home:all:default";
  keys.add(servedSetKey(viewerId, surface));
  await recordServedIds(viewerId, surface, [first.id]);
  const response = await GET(
    new Request(
      "http://localhost/api/protocols/bluesky/discover?mode=personalized"
    )
  );
  const page: DiscoveryPage = await response.json();
  expect(page.items.map((item) => item.id)).toEqual([second.id, first.id]);
});

test.each(["personalized", "trending"] as const)(
  "a %s head rotates ties from the other tab and signs the correct delivery surface",
  async (mode) => {
    const base = "bluesky:home:all:default";
    const trending = `${base}:trending`;
    const peer = mode === "personalized" ? trending : base;
    const own = mode === "personalized" ? base : trending;
    const first = post("shared", "Software engineering with a compiler");
    const second = post("unseen", "Software engineering with a debugger");
    second.createdAt = first.createdAt;
    upstream.items = [first, second];
    keys.add(servedSetKey(viewerId, peer));
    keys.add(servedSetKey(viewerId, own));
    await recordServedIds(viewerId, peer, [first.id]);
    const response = await GET(
      new Request(
        `http://localhost/api/protocols/bluesky/discover?mode=${mode}&mixed=1&federated=1&refresh=1`
      )
    );
    expect(response.status).toBe(200);
    const page: DiscoveryPage = await response.json();
    expect(page.items.map((row) => row.id)).toEqual([second.id, first.id]);
    const proof = await verifyNetworkObservation(
      viewerId,
      page.items[0]?.networkRecommendationToken ?? "",
      "delivery"
    );
    expect(proof.historySurface).toBe(own);
    expect(await redis.zcard(servedSetKey(viewerId, own))).toBe(0);
  }
);

test("graph neighbors admit a learned topic but reject avoided and unrelated posts", async () => {
  // Namespace both ends so previous runs cannot dilute the graph's specificity scores.
  const suffix = viewerId.replaceAll("-", "").slice(0, 8);
  const root = `subject${suffix}`;
  const neighbor = `related${suffix}`;
  const topics = [
    root,
    neighbor,
    ...Array.from({ length: 5 }, (_, index) => `topic${index}${suffix}`),
  ];
  await Promise.all(
    // Six neighbors span two pages. Give the tested one independent support
    // so inclusion on the first page never depends on tie ordering.
    Array.from({ length: 9 }, (_, index) =>
      recordSharedTopicRelations(
        index < 6 ? topics : [root, neighbor],
        `fixture-${root}-${index}`
      )
    )
  );
  preferences.profiles = [{ id: "default", interests: [root], name: "Anime" }];
  preferences.avoidedTopics = ["cosplay"];
  await syncPreferences();
  const game = post("game", `${neighbor} highlights from the tournament`);
  upstream.items = [
    game,
    post("avoid", `Cosplay at the ${neighbor} convention`),
    post("random", "Cooking recipes for dinner"),
  ];
  const response = await GET(
    new Request(
      `http://localhost/api/protocols/bluesky/discover?mode=personalized&level=1&cursor=${crypto.randomUUID()}`
    )
  );
  expect(response.status).toBe(200);
  const page: DiscoveryPage = await response.json();
  expect(page.items.map((item) => item.id)).toEqual([game.id]);
  expect(page.items[0]?.discoveryContext).toEqual({
    level: 1,
    interests: [root],
  });
  expect(page.moreRelatedTopics).toBe(true);
});

test("a graphless profile blends learned inventory while keeping exact pagination and safety", async () => {
  await Promise.all(
    [
      ["software", "robotics"],
      ["politics", "elections"],
    ].map((tags, index) =>
      recordNetworkSignal(
        viewerId,
        "default",
        {
          authorId: viewerId,
          createdAt: Date.now(),
          kind: "bookmark",
          tags,
        },
        `scope-test-${index}`
      )
    )
  );
  const context = await networkFeedContext(viewerId);
  expect("scopedNeighbors" in context && context.scopedNeighbors).toEqual([
    "robotics",
  ]);
  const first = post("direct", "Software development");
  const related = post("neighbor", "Robotics workshop");
  const key = discoveryCacheKey("personalized", "en", ["robotics"]);
  keys.add(key);
  await saveDiscoveryHead(key, {
    cursor: null,
    partial: false,
    items: [
      first,
      related,
      post("unknown", "Gardening"),
      { ...post("unsafe", "Robotics"), labels: ["!hide"] },
    ],
  });
  upstream.items = [first];
  const response = await GET(
    new Request(
      "http://localhost/api/protocols/bluesky/discover?mode=personalized"
    )
  );
  const result: DiscoveryPage = await response.json();
  expect(result.items.map((item) => item.id)).toEqual([first.id, related.id]);
  expect(result.items[1]?.discoveryContext?.level).toBe(1);
  expect(result.cursor).toBe(upstream.cursor);
  const next = await GET(
    new Request(
      "http://localhost/api/protocols/bluesky/discover?mode=personalized&level=1"
    )
  );
  const page: DiscoveryPage = await next.json();
  expect(page.items.map((item) => item.id)).toEqual([related.id]);
});

test("preparation omits both service pitches and model-confirmed offers without advancing the cursor", async () => {
  const { discoveryActivity, prepareDiscovery } =
    await import("@/lib/protocols/prepared-discovery");
  const { preparationKey } = await import("@asm/db");
  const context = await networkFeedContext(viewerId);
  const activity = discoveryActivity(viewerId, context, "en", "all");
  const key = `${preparationKey(activity)}:bluesky`;
  keys.add(key);
  keys.add(`${key}:lease`);
  const service = {
    ...post("pitch", "We provide software services. Contact us today!"),
    externalLink: {
      description: "",
      title: "Software services",
      url: "https://studio.example",
    },
  };
  const confirmed = post("confirmed", "Software prints in my shop now!");
  await recordPromotionObservations([
    {
      post: confirmed,
      model: {
        commercial: 0.94,
        solicitation: 0.9,
        editorial: 0.01,
        creative: 0.01,
      },
    },
  ]);
  const clean = post("ordinary", "Software testing conference schedule");
  upstream.items = [service, clean, confirmed];
  expect(await prepareDiscovery(activity)).toBe(true);
  const saved = await redis.get(key);
  expect(JSON.parse(saved ?? "null")).toMatchObject({
    primary: [clean.id],
    cursor: upstream.cursor,
  });
});

test("one active profile publishes references once and a later author fence invalidates its head", async () => {
  const { discoveryActivity, prepareDiscovery, preparedDiscovery } =
    await import("@/lib/protocols/prepared-discovery");
  const { preparationKey } = await import("@asm/db");
  const context = await networkFeedContext(viewerId);
  const activity = discoveryActivity(viewerId, context, "en", "all");
  const key = `${preparationKey(activity)}:bluesky`;
  const prefix = "asm:protocols:{inventory:v2}";
  const item = post("prepared", "Software development");
  upstream = { items: [item], cursor: crypto.randomUUID(), partial: false };
  keys.add(key);
  keys.add(`${key}:lease`);
  await redis.hset(`${prefix}:posts`, item.id, JSON.stringify(item));
  await redis.zadd(`${prefix}:time`, Date.now(), item.id);
  try {
    const results = await Promise.all([
      prepareDiscovery(activity),
      prepareDiscovery(activity),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const prepared = await preparedDiscovery(activity, context);
    expect(prepared?.page).toEqual(upstream);
    expect(await redis.get(key)).not.toContain(item.text);
    expect(
      await preparedDiscovery(
        discoveryActivity(
          viewerId,
          { ...context, revision: context.revision + 1 },
          "en",
          "all"
        ),
        context
      )
    ).toBeNull();
    const optedIn = {
      ...context,
      preferences: { ...context.preferences, showExplicitContent: true },
    };
    const combined = discoveryActivity(viewerId, optedIn, "en", "all");
    const combinedKey = `${preparationKey(combined)}:bluesky`;
    keys.add(combinedKey);
    const saved = await redis.get(key);
    if (!saved) {
      throw new Error("Expected a prepared snapshot");
    }
    await redis.set(combinedKey, saved, "EX", 90);
    expect(await preparedDiscovery(combined, optedIn)).toMatchObject({
      page: upstream,
    });
    const extendedFence = "asm:protocols:{inventory:explicit:v2}:invalidated";
    try {
      await redis.hset(extendedFence, item.id, Date.now());
      expect(await preparedDiscovery(combined, optedIn)).toBeNull();
      expect(await preparedDiscovery(activity, context)).toMatchObject({
        page: upstream,
      });
    } finally {
      await redis.hdel(extendedFence, item.id);
    }
    await redis.hset(`${prefix}:invalidated`, item.author.id, Date.now());
    expect(await preparedDiscovery(activity, context)).toBeNull();
  } finally {
    await redis.hdel(`${prefix}:invalidated`, item.author.id);
    await redis.zrem(`${prefix}:time`, item.id);
    await redis.hdel(`${prefix}:posts`, item.id);
  }
});

test("learned discovery terms invalidate a prepared cursor only when membership changes", async () => {
  const { discoveryActivity } =
    await import("@/lib/protocols/prepared-discovery");
  const current = await networkFeedContext(viewerId);
  const scope = (tagWeights: Record<string, number>) =>
    discoveryActivity(
      viewerId,
      {
        ...current,
        profile: { authorWeights: {}, tagWeights },
        selected: { ...current.selected, interests: [] },
        topicScope: undefined,
      },
      "en",
      "all"
    ).networkScope;
  const initial = scope({ astronomy: 1, physics: 2 });
  expect(scope({ astronomy: 2, physics: 1 })).toBe(initial);
  expect(scope({ astronomy: 1, gardening: 2 })).not.toBe(initial);
  expect(initial).not.toContain("astronomy");
});

test("Trending adds engaged learned neighbors without displacing an exact post or crossing pools", async () => {
  await recordNetworkSignal(
    viewerId,
    "default",
    {
      authorId: viewerId,
      createdAt: Date.now(),
      kind: "bookmark",
      tags: ["software", "robotics"],
    },
    "trending-neighbor"
  );
  const first = post("first", "Software development");
  const related = post("related", "Robotics convention report");
  const quiet = {
    ...post("quiet", "Robotics workshop"),
    upstreamCounts: { likes: 1, replies: 0, reposts: 0, quotes: 0 },
  };
  const key = discoveryCacheKey("trending", "en", ["robotics"]);
  keys.add(key);
  await saveDiscoveryHead(key, {
    cursor: null,
    partial: false,
    items: [first, related, quiet, post("random", "Cooking")],
  });
  upstream.items = [first];
  const request = new Request(
    "http://localhost/api/protocols/bluesky/discover?mode=trending"
  );
  const response = await GET(request);
  const result: DiscoveryPage = await response.json();
  expect(result.items.map((p) => p.id)).toEqual([first.id, related.id]);
  expect(result.cursor).toBe(upstream.cursor);
  expect(result.items[1]?.discoveryContext?.level).toBe(1);
});

test("Bluesky Trending preparation isolates its cursors and only admits evidenced activity", async () => {
  const { discoveryActivity, prepareDiscovery } =
    await import("@/lib/protocols/prepared-discovery");
  const { preparationKey } = await import("@asm/db");
  const context = await networkFeedContext(viewerId);
  const activity = discoveryActivity(
    viewerId,
    context,
    "en",
    "all",
    "trending"
  );
  const key = `${preparationKey(activity)}:bluesky`;
  keys.add(key);
  keys.add(`${key}:lease`);
  expect(preparationKey(activity)).not.toEqual(
    preparationKey(discoveryActivity(viewerId, context, "en", "all"))
  );
  const quiet = {
    ...post("quiet", "Software testing"),
    upstreamCounts: { likes: 1 },
  };
  const rising = {
    ...post("rising", "Software development"),
    upstreamCounts: { likes: 250 },
  };
  upstream = {
    items: [quiet, rising],
    cursor: crypto.randomUUID(),
    partial: false,
  };
  expect(await prepareDiscovery(activity)).toBe(true);
  const saved = await redis.get(key);
  expect(JSON.parse(saved ?? "null")).toMatchObject({
    primary: [rising.id],
    cursor: upstream.cursor,
  });
});

test("a single supplementary character cannot invalidate the learning receipt for a matching post", async () => {
  const item = {
    ...post("unicode", "Software release"),
    tags: ["🎨", "software", "漫画", "🚀🌙"],
  };
  upstream = { items: [item], cursor: null, partial: false };
  const response = await GET(
    new Request("http://localhost/api/protocols/bluesky/discover?mode=latest")
  );
  const page: DiscoveryPage = await response.json();
  expect(page.items[0]?.id).toBe(item.id);
  const token = page.items[0]?.networkRecommendationToken;
  expect(token).toBeString();
  const observation = await verifyNetworkObservation(viewerId, token ?? "");
  expect(observation.postId).toBe(item.id);
  expect(observation.topics).toContain("software");
  expect(observation.topics).toContain("漫画");
  expect(observation.topics).toContain("🚀🌙");
  expect(observation.topics).not.toContain("🎨");
});

const getMixedDiscovery = async (query: string) => {
  const res = await GET(
    new Request(`http://localhost/api/protocols/bluesky/discover?${query}`)
  );
  expect(res.status).toBe(200);
  return res.json() as Promise<DiscoveryPage>;
};

function federated(
  name: string,
  text: string,
  localId = 1,
  stamp = new Date().toISOString(),
  instance = "mastodon.social"
) {
  const url = `https://${instance}/@${name}`;
  const id = `https://${instance}/users/${name}`;
  return {
    ...post("mastodon", text),
    tags: [],
    source: "mastodon",
    revision: stamp,
    createdAt: stamp,
    indexedAt: stamp,
    countersObservedAt: Date.now(),
    ...(instance === "mastodon.social"
      ? {}
      : {
          reading: {
            instance,
            accountId: String(localId),
            statusId: String(localId),
          },
        }),
    id: `${id}/statuses/${localId}`,
    url: `${url}/${localId}`,
    author: {
      id,
      url,
      handle: `${name}@${instance}`,
      displayName: name,
      labels: [],
      upstreamCounts: {},
      source: "mastodon",
    },
  };
}

test("full preparation keeps the primary and 72 references readable on the previous web release", async () => {
  const { discoveryActivity, prepareDiscovery, preparedDiscovery } =
    await import("@/lib/protocols/prepared-discovery");
  const { preparationKey } = await import("@asm/db");
  const context = await networkFeedContext(viewerId);
  const activity = discoveryActivity(
    viewerId,
    context,
    "en",
    "all",
    "personalized",
    true
  );
  const key = `${preparationKey(activity)}:bluesky`;
  const prefix = "asm:protocols:{inventory:v2}";
  const primary = post("primary", "Software development on mobile");
  upstream = { items: [primary], cursor: crypto.randomUUID(), partial: false };
  keys.add(key);
  keys.add(`${key}:lease`);
  await redis.hset(`${prefix}:posts`, primary.id, JSON.stringify(primary));
  await redis.zadd(`${prefix}:time`, Date.now(), primary.id);
  try {
    await Promise.all(
      mastodonDiscoveryInstances.map((instance, origin) => {
        const inventory = mastodonInventoryFor(instance);
        keys.add(inventory);
        const rows = Array.from({ length: mastodonOriginLimit }, (_, index) =>
          federated(
            `writer${origin}x${index}`,
            `Software tests for project ${origin} part ${index}`,
            index + 1,
            undefined,
            instance
          )
        );
        return redis.set(inventory, JSON.stringify(rows), "EX", 90);
      })
    );
    expect(await prepareDiscovery(activity)).toBe(true);
    const saved = JSON.parse((await redis.get(key)) ?? "{}");
    expect(saved.federated).toHaveLength(72);
    expect(saved.additionalFederated).toHaveLength(48);
    const full = await preparedDiscovery(activity, context);
    expect(full?.federated).toHaveLength(
      mastodonOriginLimit * mastodonDiscoveryInstances.length
    );
    delete saved.directoryFederated;
    await redis.set(key, JSON.stringify(saved), "EX", 90);
    const compatible = await preparedDiscovery(activity, context);
    expect(compatible?.federated).toHaveLength(200);
    delete saved.extendedFederated;
    await redis.set(key, JSON.stringify(saved), "EX", 90);
    const previous = await preparedDiscovery(activity, context);
    expect(previous?.federated).toHaveLength(120);
    delete saved.additionalFederated;
    await redis.set(key, JSON.stringify(saved), "EX", 90);
    const legacy = await preparedDiscovery(activity, context);
    expect(legacy?.federated).toHaveLength(72);
    expect(legacy?.page.items.map((row) => row.id)).toEqual([primary.id]);
  } finally {
    await redis.hdel(`${prefix}:posts`, primary.id);
    await redis.zrem(`${prefix}:time`, primary.id);
  }
});

test.each(["personalized", "trending"] as const)(
  "prepared %s preserves direct Mastodon matches and admits only relevant learned neighbors",
  async (mode) => {
    const { discoveryActivity, prepareDiscovery, preparedDiscovery } =
      await import("@/lib/protocols/prepared-discovery");
    const { preparationKey } = await import("@asm/db");
    await recordNetworkSignal(
      viewerId,
      "default",
      {
        authorId: viewerId,
        createdAt: Date.now(),
        kind: "bookmark",
        tags: ["software", "robotics"],
      },
      "fed-neighbor"
    );
    const context = await networkFeedContext(viewerId);
    const activity = discoveryActivity(
      viewerId,
      context,
      "en",
      "all",
      mode,
      true
    );
    const key = `${preparationKey(activity)}:bluesky`;
    const prefix = "asm:protocols:{inventory:v2}";
    const primary = post("primary", "Software development on mobile");
    upstream = {
      items: [primary],
      cursor: crypto.randomUUID(),
      partial: false,
    };
    const direct = federated("dev", "Software debugging with a profiler", 391);
    const related = federated("maker", "Robotics workshop for beginners", 392);
    const unrelated = federated("other", "Garden photographs", 393);
    const ad = federated(
      "retailer",
      "🛒 In Stock Now — Robotics kit $74.21 https://example.org/products/kit",
      394
    );
    keys.add(key);
    keys.add(`${key}:lease`);
    keys.add(mastodonInventoryKey);
    await redis.hset(`${prefix}:posts`, primary.id, JSON.stringify(primary));
    await redis.zadd(`${prefix}:time`, Date.now(), primary.id);
    const query = `mode=${mode}&mixed=1&federated=1`;
    try {
      await redis.set(
        mastodonInventoryKey,
        JSON.stringify([direct, related, unrelated, ad]),
        "EX",
        90
      );
      expect(await prepareDiscovery(activity)).toBe(true);
      const prepared = await preparedDiscovery(activity, context);
      expect(prepared?.federated.map((row) => row.id).toSorted()).toEqual(
        [direct.id, related.id].toSorted()
      );
      const mixed = await getMixedDiscovery(query);
      expect(mixed.items.map((row) => row.id).toSorted()).toEqual(
        [primary.id, direct.id, related.id].toSorted()
      );
      const neighbor = mixedExternalPostSchema.parse(
        mixed.items.find((row) => row.id === related.id)
      );
      expect(neighbor).toMatchObject({
        discoveryContext: { level: 1, interests: context.selected.interests },
      });
      expect(
        mixed.items.find((row) => row.id === direct.id)?.discoveryContext
      ).toBeUndefined();
      expect(mixed.cursor?.split(".")[0]).toBe(upstream.cursor);
      const fresh = federated("newcomer", "Software testing with fuzzers", 395);
      await redis.set(
        mastodonInventoryKey,
        JSON.stringify([fresh, unrelated, ad]),
        "EX",
        90
      );
      const updated = await getMixedDiscovery(query);
      expect(updated.cursor).not.toBe(mixed.cursor);
      expect(updated.cursor?.split(".")[0]).toBe(upstream.cursor);
      expect(
        updated.items
          .filter((row) => row.source === "mastodon")
          .map((row) => row.id)
      ).toEqual([fresh.id]);
    } finally {
      await redis.hdel(`${prefix}:posts`, primary.id);
      await redis.zrem(`${prefix}:time`, primary.id);
    }
  }
);

test("Mastodon-only uses learned topics on ranked feeds and respects profile, engagement and source boundaries", async () => {
  await recordNetworkSignal(
    viewerId,
    "default",
    {
      authorId: viewerId,
      createdAt: Date.now(),
      kind: "bookmark",
      tags: ["software", "robotics"],
    },
    "federated-topic"
  );
  const eligible = federated("maker", "Robotics for schools", 401);
  const quiet = federated("quiet", "Robotics exhibition opens", 402);
  quiet.upstreamCounts.likes = 1;
  keys.add(mastodonInventoryKey);
  await redis.set(
    mastodonInventoryKey,
    JSON.stringify([eligible, quiet, federated("other", "Gardening", 403)]),
    "EX",
    90
  );
  const query = "mixed=1&federated=1&source=mastodon&refresh=1";
  const latest = await getMixedDiscovery(`${query}&mode=latest`);
  const other = await getMixedDiscovery(
    `${query}&mode=trending&profile=${politicsProfile}`
  );
  const trending = await getMixedDiscovery(`${query}&mode=trending`);
  expect(latest.items).toEqual([]);
  expect(other.items).toEqual([]);
  expect(trending.items.map((row) => row.id)).toEqual([eligible.id]);
  expect(read).not.toHaveBeenCalled();
});

test("All networks keeps eligible Mastodon results when Bluesky is rate limited", async () => {
  read.mockRejectedValueOnce(
    new ProtocolGatewayError(429, "upstream_unavailable", 60)
  );
  const posts = [
    federated("otter", "Software debugging with a deterministic profiler"),
    federated("puffin", "Software compiler optimizations for embedded systems"),
    federated("tern", "Software release automation and testing tools"),
  ];
  keys.add(mastodonInventoryKey);
  await redis.set(mastodonInventoryKey, JSON.stringify(posts), "EX", 60);
  const page = await getMixedDiscovery("mode=latest&mixed=1&federated=1");
  expect(page).toMatchObject({
    sourceStatus: { reason: "rate_limited" },
    cursor: null,
  });
  expect(page.items.map((item) => item.id).toSorted()).toEqual(
    posts.map((item) => item.id).toSorted()
  );
});

test("Mastodon-only discovery applies the same profile rules without an AT read or fallback", async () => {
  const allowed = federated(
    "goose",
    "Software debugging with a deterministic profiler"
  );
  const unrelated = federated("gander", "Election news and politics");
  keys.add(mastodonInventoryKey);
  await redis.set(
    mastodonInventoryKey,
    JSON.stringify([allowed, unrelated]),
    "EX",
    60
  );
  delete process.env.ASM_MASTODON_READS;
  const request = "mode=latest&source=mastodon&mixed=1&federated=1";
  const page = await getMixedDiscovery(request);
  expect(page.items.map((item) => item.id)).toEqual([allowed.id]);
  expect(page.cursor).toBeNull();
  const legacy = await getMixedDiscovery("mode=latest&source=mastodon");
  expect(legacy.items).toEqual([]);
  const video = await getMixedDiscovery(`${request}&content=video`);
  expect(video.items).toEqual([]);
  process.env.ASM_MASTODON_READS = "0";
  const disabled = await getMixedDiscovery(request);
  expect(disabled.items).toEqual([]);
  expect(read).not.toHaveBeenCalled();
});

test("mixed discovery ranks eligible Mastodon supplements without leaking them to old clients, other profiles or repeating them on continuations", async () => {
  const allowed = federated(
    "alice",
    "Software debugging with a deterministic profiler"
  );
  const unrelated = federated("bob", "Election news and politics");
  const expired = {
    ...federated("carol", "Open source software projects"),
    countersObservedAt: Date.now() - 100_000,
  };
  const low = federated(
    "dawn",
    "Software release notes and performance benchmarks",
    4,
    allowed.createdAt
  );
  low.upstreamCounts.likes = 0;
  const later = {
    ...federated(
      "rustacean",
      "Software compiler optimizations and memory allocation"
    ),
    createdAt: new Date(Date.now() - 90_000).toISOString(),
  };
  keys.add(mastodonInventoryKey);
  await redis.set(
    mastodonInventoryKey,
    JSON.stringify([allowed, unrelated, expired, low, later]),
    "EX",
    60
  );
  await mutateExternalPost({
    action: "bookmark",
    active: true,
    userId: viewerId,
    uri: allowed.id,
    post: mastodonPostSchema.parse(allowed),
  });
  process.env.ASM_MASTODON_READS = "0";
  const disabled = await getMixedDiscovery("mode=latest&mixed=1&federated=1");
  expect(disabled.items.every((item) => item.source === "bluesky")).toBe(true);
  process.env.ASM_MASTODON_READS = "1";
  const head = await getMixedDiscovery("mode=latest&mixed=1&federated=1");
  expect(
    head.items.find((item) => item.id === allowed.id)?.asm?.bookmarked
  ).toBe(true);
  await prisma.orm.public.ExternalPosts.where({
    uri: allowed.id,
  }).deleteAndCount();
  expect(head.cursor?.split(".")[0]).toBe(upstream.cursor);
  expect(head.items.map((x) => x.id)).toContain(upstream.items[1].id);
  expect(
    head.items.filter((x) => x.source === "mastodon").map((x) => x.id)
  ).toEqual([allowed.id, low.id]);
  const ranked = await getMixedDiscovery("mode=trending&mixed=1&federated=1");
  const supplement = ranked.items.find((x) => x.source === "mastodon");
  expect(supplement?.id).toBe(allowed.id);
  expect(ranked.items.map((x) => x.id)).not.toContain(low.id);
  expect(supplement?.networkRecommendationToken).toBeString();
  const receipt = await verifyNetworkObservation(
    viewerId,
    supplement?.networkRecommendationToken ?? ""
  );
  expect(receipt.source).toBe("mastodon");
  const legacy = await getMixedDiscovery("mode=latest&mixed=1");
  const only = await getMixedDiscovery("mode=latest&federated=1");
  const original = upstream;
  upstream = {
    cursor: crypto.randomUUID(),
    partial: false,
    items: [
      {
        ...post("nextpage", "Software concurrency with virtual threads"),
        createdAt: new Date(Date.now() - 120_000).toISOString(),
      },
    ],
  };
  const next = await getMixedDiscovery(
    `mode=latest&mixed=1&federated=1&cursor=${head.cursor}`
  );
  expect(next.items.map((item) => item.id)).toContain(later.id);
  expect(next.items.map((item) => item.id)).toContain(upstream.items[0].id);
  expect(
    next.items.some((item) =>
      head.items.some((previous) => previous.id === item.id)
    )
  ).toBe(false);
  const times = [...head.items, ...next.items].map((item) =>
    Date.parse(item.createdAt)
  );
  expect(times).toEqual(times.toSorted((a, b) => b - a));
  upstream = original;
  for (const page of [legacy, only]) {
    expect(page.items.every((item) => item.source === "bluesky")).toBe(true);
  }
  await redis.set(mastodonInventoryKey, "malformed", "EX", 60);
  const fallback = await getMixedDiscovery("mode=latest&mixed=1&federated=1");
  expect(fallback.items.map((x) => x.id)).toEqual(
    legacy.items.map((x) => x.id)
  );
});

function primaryPage(page: number, start: number): DiscoveryPage {
  return {
    cursor: page < 9 ? crypto.randomUUID() : null,
    partial: false,
    items: Array.from({ length: 10 }, (_, offset) => {
      const index = page * 10 + offset;
      const item = post(`level${index}`, `Software case ${index}`);
      const time = new Date(start - index * 1000).toISOString();
      return { ...item, createdAt: time, indexedAt: time };
    }),
  };
}

async function seedMixedInventory(start: number) {
  process.env.ASM_MASTODON_READS = "1";
  const rows = Array.from({ length: 10 }, (_, index) =>
    federated(
      `engineer${index}`,
      `Software update ${index}`,
      index + 1,
      new Date(start - index * 10_000 - 4500).toISOString()
    )
  );
  keys.add(mastodonInventoryKey);
  await redis.set(mastodonInventoryKey, JSON.stringify(rows), "EX", 90);
  return rows;
}

test("one malformed Mastodon row cannot suppress a whole origin and malformed windows fail closed", async () => {
  const { mastodonWindow } =
    await import("@/lib/protocols/mastodon-candidates");
  const valid = federated("valid", "Software architecture", 11);
  const bad = {
    ...federated("broken", "Software invalid", 12),
    media: [{ type: "video", url: "invalid" }],
  };
  const stale = {
    ...federated("old", "Software outdated", 13),
    countersObservedAt: Date.now() - 95_000,
  };
  const scoped = {
    ...federated("personal", "Software scope", 14),
    networkRecommendationToken: "private",
  };
  keys.add(mastodonInventoryKey);
  await redis.set(
    mastodonInventoryKey,
    JSON.stringify([valid, bad, stale, scoped]),
    "EX",
    90
  );
  const window = mastodonWindow(["test", viewerId], redis);
  const { signal } = new AbortController();
  const head = await window.read(undefined, signal);
  expect(head.map((item) => item.id)).toEqual([valid.id]);
  const validReference = { id: valid.id, revision: valid.revision };
  const malformed = { id: valid.id, revision: "malformed" };
  expect(
    await window.read(undefined, signal, [validReference, malformed])
  ).toEqual([]);
  const badWindow = mastodonWindow(["test", viewerId], {
    eval: (...args) => redis.eval(...args),
    get: () => Promise.resolve(JSON.stringify([validReference, malformed])),
    set: () => Promise.resolve("OK"),
  });
  expect(await badWindow.read(crypto.randomUUID(), signal)).toEqual([]);
});

test.each(["latest", "personalized"] as const)(
  "%s handles a Mastodon review that clears after older posts were served",
  async (mode) => {
    const start = Date.now() - 1000;
    const [entry, older] = await seedMixedInventory(start);
    const pending = mastodonPostSchema.parse({
      ...entry,
      media: [
        {
          url: mastodonAttachmentPath(entry.id, entry.revision, 0),
          type: "image",
          height: 480,
          width: 320,
          alt: "Software demo",
        },
      ],
    });
    trackedSafety.add(externalMediaSafetyInput(pending).key);
    await redis.set(
      mastodonInventoryKey,
      JSON.stringify([pending, older]),
      "EX",
      90
    );
    upstream = primaryPage(0, start);
    const query = `mode=${mode}&mixed=1&federated=1`;
    const head = await getMixedDiscovery(query);
    expect(head.cursor).toBeString();
    expect(head.items.some((item) => item.id === pending.id)).toBe(false);
    await markSafe(pending);
    upstream = primaryPage(1, start);
    const next = await getMixedDiscovery(`${query}&cursor=${head.cursor}`);
    expect(next.items.some((item) => item.id === pending.id)).toBe(
      mode !== "latest"
    );
    if (mode === "latest") {
      expect(next.items.some((item) => item.id === older.id)).toBe(true);
      const times = [...head.items, ...next.items].map((item) =>
        Date.parse(item.createdAt)
      );
      expect(times).toEqual(times.toSorted((a, b) => b - a));
      upstream = primaryPage(0, start);
      const refreshed = await getMixedDiscovery(`${query}&refresh=1`);
      expect(refreshed.items.some((item) => item.id === pending.id)).toBe(true);
    }
  }
);

test("Latest defers supplements across an empty advancing primary window", async () => {
  const start = Date.now() - 1000;
  const rows = await seedMixedInventory(start);
  const query = "mode=latest&mixed=1&federated=1";
  upstream = { items: [], cursor: crypto.randomUUID(), partial: false };
  const head = await getMixedDiscovery(query);
  expect(head.items).toEqual([]);
  expect(head.cursor).toBeString();
  upstream = primaryPage(0, start);
  const next = await getMixedDiscovery(`${query}&cursor=${head.cursor}`);
  expect(
    next.items
      .filter((item) => item.source === "mastodon")
      .map((item) => item.id)
  ).toEqual([rows[0].id]);
});

function seedTerminalInventory(start: number) {
  return Promise.all(
    mastodonDiscoveryInstances.slice(0, 2).map(async (instance, origin) => {
      const key = mastodonInventoryFor(instance);
      keys.add(key);
      const entries = Array.from({ length: 32 }, (_, index) => {
        const id = index + origin * 32;
        return federated(
          `writer${id}`,
          `Software report ${id}`,
          id + 1,
          new Date(start - 60_000 - 1000 * id).toISOString(),
          instance
        );
      });
      await redis.set(key, JSON.stringify(entries), "EX", 90);
      return entries;
    })
  );
}

test.each([false, true])(
  "Latest resumes both sources in order across overflow (advancing: %s)",
  async (advancing) => {
    const start = Date.now() - 1000;
    const inventory = await seedTerminalInventory(start);
    const rows = inventory.flat();
    const primary = {
      ...post("one", "Software test design"),
      createdAt: new Date(start - 113_500).toISOString(),
    };
    upstream = {
      cursor: advancing ? crypto.randomUUID() : null,
      partial: false,
      items: [primary],
    };
    const query = "mode=latest&mixed=1&federated=1";
    const head = await getMixedDiscovery(query);
    expect(head.items.map((item) => item.id)).toEqual(
      rows.slice(0, 50).map((item) => item.id)
    );
    expect(head.cursor).toBeString();
    const reads = read.mock.calls.length;
    const tail = await getMixedDiscovery(`${query}&cursor=${head.cursor}`);
    expect(read.mock.calls.length).toBe(reads);
    const received = [...head.items, ...tail.items];
    if (advancing) {
      expect(tail.cursor?.split(".")[0]).toBe(upstream.cursor);
      upstream = { cursor: null, partial: false, items: [] };
      const last = await getMixedDiscovery(`${query}&cursor=${tail.cursor}`);
      expect(last.cursor).toBeNull();
      received.push(...last.items);
    } else {
      expect(tail.cursor).toBeNull();
    }
    expect(received.map((item) => item.id)).toEqual(
      [...rows.slice(0, 54), primary, ...rows.slice(54)].map((item) => item.id)
    );
    const invalidated = "asm:protocols:{inventory:v2}:invalidated";
    await redis.hset(invalidated, primary.id, Date.now());
    try {
      const stale = await GET(
        new Request(
          `http://localhost/api/protocols/bluesky/discover?${query}&cursor=${head.cursor}`
        )
      );
      expect(stale.status).toBe(410);
      expect(read.mock.calls.length).toBe(reads + Number(advancing));
    } finally {
      await redis.hdel(invalidated, primary.id);
    }
  }
);

test.each([
  ["personalized", false, false],
  ["trending", false, false],
  ["personalized", true, true],
  ["trending", true, false],
] as const)(
  "a ranked %s window rechecks its tail and continues upstream (advisory=%s, explicit=%s)",
  async (mode, advisory, explicit) => {
    if (advisory) {
      preferences = {
        ...preferences,
        showExplicitContent: explicit,
        blueskyLabels: { other: "show", abuse: "hide", misleading: "hide" },
      };
      await syncPreferences();
    }
    const items = Array.from({ length: 40 }, (_, index) => {
      const row = post(
        `candidate${index}`,
        `Software design journal entry ${index}`
      );
      if (index < 20) {
        row.createdAt = new Date(Date.now() - 18 * 3_600_000).toISOString();
        row.upstreamCounts.likes = 15;
      }
      return row;
    });
    upstream = { cursor: crypto.randomUUID(), partial: false, items };
    const query = `mode=${mode}&mixed=1&federated=1`;
    const head = await getMixedDiscovery(`${query}&refresh=1`);
    expect(
      read.mock.calls.some(
        (args) => args[10] && args[9] === advisory && args[6] === explicit
      )
    ).toBe(true);
    expect(head.items).toHaveLength(20);
    expect(
      head.items.some((item) =>
        items.slice(20).some((row) => item.id === row.id)
      )
    ).toBe(true);
    const calls = read.mock.calls.length;
    const resume = `${query}&cursor=${head.cursor}`;
    const getStatus = async (requestedMode: string) => {
      const params = resume.replace(mode, requestedMode);
      const response = await GET(
        new Request(`http://localhost/api/protocols/bluesky/discover?${params}`)
      );
      return response.status;
    };
    expect(await getStatus("latest")).toBe(410);
    const tail = await getMixedDiscovery(resume);
    expect(read.mock.calls).toHaveLength(calls);
    expect(tail.items).toHaveLength(20);
    expect(
      [...head.items, ...tail.items].map((item) => item.id).toSorted()
    ).toEqual(items.map((item) => item.id).toSorted());
    expect(tail.cursor?.split(".")[0]).toBe(upstream.cursor);
    const invalidated = advisory
      ? `asm:protocols:{inventory:${explicit ? "advisory-adult" : "advisory"}:v1}:invalidated`
      : "asm:protocols:{inventory:v2}:invalidated";
    const withdrawn = tail.items[0]?.id;
    if (!withdrawn) {
      throw new Error("Missing deferred primary post");
    }
    await redis.hset(invalidated, withdrawn, Date.now());
    try {
      expect(await getStatus(mode)).toBe(410);
    } finally {
      await redis.hdel(invalidated, withdrawn);
    }
    upstream = {
      cursor: null,
      partial: false,
      items: [post("last", "Software testing and static typing")],
    };
    const last = await getMixedDiscovery(`${query}&cursor=${tail.cursor}`);
    expect(last.cursor).toBeNull();
    expect(last.items.map((item) => item.id)).toEqual([upstream.items[0]?.id]);
  }
);

test("a sparse primary cannot cap Mastodon discovery or strand an eligible tail", async () => {
  const start = Date.now() - 1000;
  upstream = {
    cursor: null,
    partial: false,
    items: [post("one", "Software test design")],
  };
  const all = await seedTerminalInventory(start);
  const query = "mode=latest&mixed=1&federated=1";
  const head = await getMixedDiscovery(query);
  expect(head.items.length).toBe(50);
  expect(head.cursor).toBeString();
  const reads = read.mock.calls.length;
  const tail = await getMixedDiscovery(`${query}&cursor=${head.cursor}`);
  expect(tail.cursor).toBeNull();
  expect(read.mock.calls.length).toBe(reads);
  const items = [...head.items, ...tail.items];
  expect(items.map((item) => item.id)).toEqual(
    [...upstream.items, ...all.flat()].map((item) => item.id)
  );
});

test("a full origin pages past 25 results without replaying new or edited IDs on a continuation", async () => {
  const start = Date.now() - 60_000;
  const rows = Array.from({ length: 40 }, (_, index) =>
    federated(
      `writer${index}`,
      `Software test report ${index}`,
      500 + index,
      new Date(start - index * 1000).toISOString()
    )
  );
  keys.add(mastodonInventoryKey);
  await redis.set(mastodonInventoryKey, JSON.stringify(rows), "EX", 90);
  const query = "mode=latest&mixed=1&federated=1&source=mastodon";
  const head = await getMixedDiscovery(query);
  expect(head.items.map((row) => row.id)).toEqual(
    rows.slice(0, 25).map((row) => row.id)
  );
  expect(head.cursor).toBeString();
  const revision = new Date().toISOString();
  const changed = { ...rows[25], revision, indexedAt: revision };
  const newcomer = federated("newarrival", "Software performance tests", 640);
  await redis.set(
    mastodonInventoryKey,
    JSON.stringify([newcomer, changed, ...rows.slice(27)]),
    "EX",
    90
  );
  const next = await getMixedDiscovery(`${query}&cursor=${head.cursor}`);
  expect(next.items.map((row) => row.id)).toEqual(
    rows.slice(27).map((row) => row.id)
  );
  expect(next.cursor).toBeNull();
  expect(read).not.toHaveBeenCalled();
});

test("two mixed heads sharing a primary cursor resume their own pending snapshots", async () => {
  const start = Date.now() - 1000;
  const rows = await seedMixedInventory(start);
  const query = "mode=latest&mixed=1&federated=1";
  upstream = primaryPage(0, start);
  const first = await getMixedDiscovery(query);
  const extra = federated(
    "newarrival",
    "Software release notes",
    700,
    rows[1].createdAt
  );
  await redis.set(
    mastodonInventoryKey,
    JSON.stringify([rows[0], extra, ...rows.slice(2)]),
    "EX",
    90
  );
  const second = await getMixedDiscovery(query);
  expect(first.cursor).not.toBe(second.cursor);
  const [primary, token] = second.cursor?.split(".") ?? [];
  expect(primary).toBe(upstream.cursor);
  expect(first.cursor?.split(".")[0]).toBe(primary);
  await redis.set(
    mastodonInventoryKey,
    JSON.stringify([extra, ...rows]),
    "EX",
    90
  );
  upstream = primaryPage(1, start);
  const one = await getMixedDiscovery(`${query}&cursor=${first.cursor}`);
  const two = await getMixedDiscovery(
    `${query}&cursor=${primary}&window=${token}`
  );
  expect(
    one.items.filter((row) => row.source === "mastodon").map((row) => row.id)
  ).toEqual([rows[1].id]);
  expect(
    two.items.filter((row) => row.source === "mastodon").map((row) => row.id)
  ).toEqual([extra.id]);
  for (const page of [one, two]) {
    expect(
      page.items.filter((row) => row.source === "bluesky").map((row) => row.id)
    ).toEqual(upstream.items.map((row) => row.id));
  }
});

test("Latest preserves all 100 primary posts across ten chronological mixed pages", async () => {
  const start = Date.now() - 1000;
  const supplements = await seedMixedInventory(start);
  const cursors = new Set<string>();
  const received: ExternalPost[] = [];
  let query = "mode=latest&mixed=1&federated=1";
  for (let page = 0; page < 10; page += 1) {
    upstream = primaryPage(page, start);
    // oxlint-disable-next-line no-await-in-loop -- the previous page owns the continuation
    const result = await getMixedDiscovery(query);
    expect(
      result.items
        .filter((item) => item.source === "bluesky")
        .map((item) => item.id)
    ).toEqual(upstream.items.map((item) => item.id));
    expect(result.cursor?.split(".")[0] ?? null).toBe(upstream.cursor);
    received.push(...result.items);
    if (result.cursor) {
      expect(cursors.has(result.cursor)).toBe(false);
      cursors.add(result.cursor);
      query = `mode=latest&mixed=1&federated=1&cursor=${result.cursor}`;
    }
  }
  expect(cursors.size).toBe(9);
  expect(
    received.filter((item) => item.source === "mastodon").map((item) => item.id)
  ).toEqual(supplements.map((item) => item.id));
  expect(new Set(received.map((item) => item.id)).size).toBe(110);
  const times = received.map((item) => Date.parse(item.createdAt));
  expect(times).toEqual(times.toSorted((a, b) => b - a));
});

// This opt-in measurement uses the real gateway, policy, PostgreSQL and Redis
// with disposable guest cookies and fixture upstream reads. No public traffic.
if (
  process.env.ASM_TEST_CONTAINERS === "1" &&
  process.env.ASM_TEST_MIXED_LOAD === "1"
) {
  test("measure mixed discovery under independent guest bursts", async () => {
    session = null;
    const start = Date.now() - 1000;
    await seedMixedInventory(start);
    upstream = primaryPage(0, start);
    const cache = await cacheKey("trending");
    const measure = async (concurrency: number, warm: boolean) => {
      await (warm ? seedHead("trending", upstream) : cacheRedis.del(cache));
      const before = process.cpuUsage();
      const requests = Array.from(
        { length: concurrency },
        () =>
          new Request(
            "http://localhost/api/protocols/bluesky/discover?mode=trending&mixed=1&federated=1",
            { headers: protocolRequestHeaders() }
          )
      );
      read.mockClear();
      const records = await Promise.all(
        requests.map(async (request) => {
          const begin = performance.now();
          const response = await GET(request);
          const bytes = await response.bytes();
          const body = JSON.parse(
            new TextDecoder().decode(bytes)
          ) as DiscoveryPage;
          const items = body.items ?? [];
          return {
            ms: performance.now() - begin,
            bytes: bytes.length,
            status: response.status,
            primary: items.filter((item) => item.source === "bluesky").length,
            additional: items.filter((item) => item.source === "mastodon")
              .length,
            duplicates:
              items.length - new Set(items.map((item) => item.id)).size,
          };
        })
      );
      const cpu = process.cpuUsage(before);
      const times = records.map((entry) => entry.ms).toSorted((a, b) => a - b);
      const percentiles = [0.5, 0.95, 0.99].map((fraction) =>
        Math.ceil(times[Math.ceil(times.length * fraction) - 1] ?? 0)
      );
      const errors = records.filter((entry) => entry.status !== 200).length;
      const primary = records.reduce((sum, entry) => sum + entry.primary, 0);
      const additional = records.reduce(
        (sum, entry) => sum + entry.additional,
        0
      );
      const bytes = records.reduce((sum, entry) => sum + entry.bytes, 0);
      process.stdout.write(
        `${JSON.stringify({
          event: "mixed_load",
          concurrency,
          warm,
          percentiles,
          errors,
          primary,
          additional,
          bytes,
          upstreamReads: read.mock.calls.length,
          cpuMs: Math.round((cpu.system + cpu.user) / 1000),
          rss: process.memoryUsage().rss,
        })}\n`
      );
      expect(errors).toBe(0);
      expect(primary).toBe(concurrency * upstream.items.length);
      expect(additional).toBeGreaterThan(0);
      expect(records.every((entry) => !entry.duplicates)).toBe(true);
    };
    for (const concurrency of [1, 10, 50, 100]) {
      for (const warm of [false, true]) {
        // oxlint-disable-next-line no-await-in-loop -- each burst needs an isolated cache state
        await measure(concurrency, warm);
      }
    }
  }, 60_000);
}

const searchRequest = (query: string) =>
  new Request(`http://localhost/api/protocols/bluesky/search?${query}`);
test("Scoped search and hashtags find live Mastodon identities and drop withdrawn records", async () => {
  const { GET: search } = await import("../search/route");
  const { GET: hashtag } = await import("../hashtag/route");
  const entry = {
    ...federated("reader", "Software development and #rust"),
    tags: ["rust"],
  };
  keys.add(mastodonInventoryKey);
  await redis.set(mastodonInventoryKey, JSON.stringify([entry]), "EX", 60);
  const flags = "mixed=1&federated=1&source=mastodon";
  const profile = await search(
    searchRequest(`q=@reader@mastodon.social&kind=user&${flags}`)
  );
  expect(profile.status).toBe(200);
  expect(await profile.json()).toMatchObject({
    profiles: [{ id: entry.author.id, source: "mastodon" }],
    posts: [],
  });
  const mixed = await search(searchRequest("q=software&mixed=1&federated=1"));
  const body = (await mixed.json()) as { posts: { source: string }[] };
  expect(body.posts.map((item) => item.source)).toContain("mastodon");
  expect(body.posts.map((item) => item.source)).toContain("bluesky");
  const legacy = await search(searchRequest("q=software"));
  const old = (await legacy.json()) as { posts: { source: string }[] };
  expect(old.posts.every((item) => item.source === "bluesky")).toBe(true);
  const tag = await hashtag(searchRequest(`tag=rust&${flags}`));
  expect(await tag.json()).toMatchObject({ items: [{ id: entry.id }] });
  await redis.del(mastodonInventoryKey);
  const withdrawn = await search(searchRequest(`q=software&${flags}`));
  expect(await withdrawn.json()).toMatchObject({ posts: [], profiles: [] });
});

test("Gusts only returns a reviewed Mastodon clip for a capable client and an exact revision", async () => {
  const entry = federated("filmer", "Software profiling workflow");
  const item = mastodonPostSchema.parse({
    ...entry,
    media: [
      {
        url: mastodonAttachmentPath(entry.id, entry.revision, 0),
        type: "video",
        height: 480,
        width: 320,
        alt: "Demo",
      },
    ],
  });
  const query = "mode=latest&mixed=1&federated=1&source=mastodon&content=video";
  keys.add(mastodonInventoryKey);
  trackedSafety.add(externalMediaSafetyInput(item).key);
  await redis.set(mastodonInventoryKey, JSON.stringify([item]), "EX", 60);
  const unknown = await getMixedDiscovery(`${query}&clips=1`);
  expect(unknown.items).toEqual([]);
  expect(coverage.at(-1)).toMatchObject({
    mastodon_window_videos: 1,
    mastodon_visible_videos: 1,
    clip_engagement_loss: 0,
    mastodon_matched: 1,
    mastodon_review_input: 1,
    mastodon_eligible: 0,
  });
  await markSafe(item);
  const legacy = await getMixedDiscovery(query);
  expect(legacy.items).toEqual([]);
  const reviewed = await getMixedDiscovery(`${query}&clips=1`);
  expect(reviewed.items.map((row) => row.id)).toEqual([item.id]);
  const edited = new Date(Date.parse(item.revision) + 1).toISOString();
  const update = {
    ...item,
    revision: edited,
    media: item.media.map((asset) => ({
      ...asset,
      url: mastodonAttachmentPath(item.id, edited, 0),
    })),
  };
  trackedSafety.add(externalMediaSafetyInput(update).key);
  await redis.set(mastodonInventoryKey, JSON.stringify([update]), "EX", 60);
  const next = await getMixedDiscovery(`${query}&clips=1`);
  expect(next.items).toEqual([]);
});

test("cold Gusts allows endorsed recent local clips only after review and never relaxes Trending or Explore", async () => {
  session = null;
  const rows = [1, 2, 3, 4, 5].map((id) => {
    const created = new Date(
      Date.now() - (id === 4 ? 8 * 86_400_000 : 3_600_000)
    ).toISOString();
    const entry = federated(
      `filmer${id}`,
      `Software profiling workflow ${id}`,
      id,
      created
    );
    return mastodonPostSchema.parse({
      ...entry,
      upstreamCounts: {
        likes: id === 2 || id === 3 ? 0 : 1,
        reposts: id === 2 ? 1 : 0,
        replies: id === 3 ? 1 : 0,
        quotes: 0,
      },
      media: [
        {
          url: mastodonAttachmentPath(entry.id, entry.revision, 0),
          type: "video",
          height: 480,
          width: 320,
          alt: "Demo",
        },
      ],
    });
  });
  keys.add(mastodonInventoryKey);
  trackedSafety.add(externalMediaSafetyInput(rows[4]).key);
  await redis.set(mastodonInventoryKey, JSON.stringify(rows), "EX", 60);
  await Promise.all(rows.slice(0, 4).map((clip) => markSafe(clip)));
  const flags = "mixed=1&federated=1&source=mastodon&content=video&clips=1";
  const page = await getMixedDiscovery(`${flags}&mode=latest`);
  expect(page.items.map((clip) => clip.id).toSorted()).toEqual(
    rows
      .slice(0, 2)
      .map((clip) => clip.id)
      .toSorted()
  );
  coverage.length = 0;
  const trending = await getMixedDiscovery(`${flags}&mode=trending`);
  expect(coverage.at(-1)).toMatchObject({
    mastodon_window_videos: 5,
    mastodon_visible_videos: 5,
    clip_engagement_loss: 5,
    clip_label_loss: 0,
    clip_topic_loss: 0,
    clip_preference_loss: 0,
    clip_language_loss: 0,
    clip_age_loss: 0,
    mastodon_matched: 0,
    serving_surface: "default",
  });
  const explore = await getMixedDiscovery(
    `${flags}&mode=latest&surface=explore`
  );
  const home = await getMixedDiscovery(
    "mode=latest&mixed=1&federated=1&source=mastodon&clips=1"
  );
  expect(trending.items).toEqual([]);
  expect(explore.items).toEqual([]);
  expect(home.items).toEqual([]);
});

test("an empty primary does not hide verified arrivals and reordered snapshots cannot announce them twice", async () => {
  const { discoveryActivity, prepareDiscovery, preparedDiscovery } =
    await import("@/lib/protocols/prepared-discovery");
  const { preparationKey } = await import("@asm/db");
  const { FEED_EVENTS_CHANNEL } = await import("@asm/protocols/discovery");
  const context = await networkFeedContext(viewerId);
  const activity = discoveryActivity(
    viewerId,
    context,
    "en",
    "all",
    "personalized",
    true
  );
  const key = `${preparationKey(activity)}:bluesky`;
  for (const name of [
    key,
    `${key}:lease`,
    `${key}:accepted`,
    mastodonInventoryKey,
  ]) {
    keys.add(name);
  }
  upstream = { items: [], cursor: null, partial: false };
  const first = federated("dev", "Software debugging with a profiler", 581);
  const next = federated("maker", "Software builds and reproducibility", 582);
  const scopedSubscriber = redis.duplicate();
  const events: string[] = [];
  scopedSubscriber.on("message", (_, raw) => {
    if (raw.includes(viewerId)) {
      events.push(raw);
    }
  });
  await scopedSubscriber.subscribe(FEED_EVENTS_CHANNEL);
  const prepare = async (items: ExternalPost[]) => {
    await redis.del(`${key}:lease`);
    await redis.set(mastodonInventoryKey, JSON.stringify(items), "EX", 90);
    expect(await prepareDiscovery(activity)).toBe(true);
  };
  try {
    await prepare([first]);
    const snapshot = await preparedDiscovery(activity, context);
    expect(snapshot?.federated.map((row) => row.id)).toEqual([first.id]);
    await prepare([next, first]);
    await prepare([first, next]);
    await scopedSubscriber.ping();
    expect(events).toHaveLength(1);
    expect(JSON.parse(events[0])).toMatchObject({
      viewerId,
      mode: "personalized",
    });
    expect(events[0]).not.toContain(first.id);
  } finally {
    await scopedSubscriber.quit();
  }
});

test("a corroborated origin fills spare capacity, rejects foreign rows and disappears when its roster expires", async () => {
  const host = "peer.example.net";
  const key = mastodonInventoryFor(host);
  keys.add(key);
  keys.add(mastodonPeerKey);
  const local = federated(
    "tester",
    "Software design notes",
    1,
    undefined,
    host
  );
  const foreign = federated("foreign", "Software review", 2);
  const old = {
    ...federated("expired", "Software update", 3, undefined, host),
    countersObservedAt: Date.now() - 120_000,
  };
  await redis.set(key, JSON.stringify([local, foreign, old]), "EX", 60);
  await redis.set(mastodonPeerKey, JSON.stringify([host]), "EX", 60);
  const query = "mode=latest&mixed=1&federated=1&source=mastodon";
  const current = await getMixedDiscovery(query);
  expect(current.items.map((row) => row.id)).toEqual([local.id]);
  keys.add(mastodonSubjectKey);
  await redis.set(mastodonSubjectKey, JSON.stringify([host]), "EX", 60);
  const both = await getMixedDiscovery(query);
  expect(both.items.map((row) => row.id)).toEqual([local.id]);
  await redis.del(mastodonPeerKey);
  const exact = await getMixedDiscovery(query);
  expect(exact.items.map((row) => row.id)).toEqual([local.id]);
  await redis.del(mastodonSubjectKey);
  const after = await getMixedDiscovery(query);
  expect(after.items).toEqual([]);
});
test("internal discovery requires a fresh reader grant and signs the final page slots", async () => {
  const previousMode = process.env.ASM_DISCOVERY_V2;
  const previousReaders = process.env.ASM_DISCOVERY_V2_READERS;
  const key = discoveryApprovalKey(viewerId);
  keys.add(key);
  const context = await networkFeedContext(viewerId);
  const grant = {
    issuedAt: Date.now(),
    study: "discovery-mmr-v2",
    viewer: viewerId,
    profileId: context.selected.id,
    revision: context.revision,
    internal: true,
    consent: true,
    review: crypto.randomUUID(),
    gradedPairs: 50,
    expiresAt: Date.now() + 60_000,
    safetyPassed: true,
    qualityPassed: true,
    performancePassed: true,
    attributionPassed: true,
    shadowPassed: true,
  };
  const reader = {
    viewer: viewerId,
    profileId: grant.profileId,
    revision: grant.revision,
  };
  for (const override of [
    { internal: false },
    { consent: false },
    { viewer: "other" },
    { profileId: "other" },
    { revision: grant.revision + 1 },
    { gradedPairs: 0 },
    { review: undefined },
    { study: "other" },
    { safetyPassed: false },
    { qualityPassed: false },
    { performancePassed: false },
    { attributionPassed: false },
    { shadowPassed: false },
    { expiresAt: Date.now() },
    { issuedAt: Date.now() + 10_000 },
    { expiresAt: Date.now() + 2 * 86_400_000 },
  ]) {
    expect(
      approvedDiscoveryReader(
        reader,
        JSON.stringify({ ...grant, ...override }),
        Date.now()
      )
    ).toBe(false);
  }
  const rows = Array.from({ length: 10 }, (_, index) => ({
    ...post(`item${index}`, `Software tutorial about React compiler ${index}`),
    externalLink: {
      url: `https://example.test/${index === 1 ? 0 : index}`,
      title: "Software",
      description: "Programming",
    },
  }));
  const ordered = composeDiscoveryPage(rows);
  expect(ordered.slice(0, 2)).toEqual([rows[0], rows[2]]);
  expect(new Set(ordered)).toEqual(new Set(rows));
  expect(composeDiscoveryPage([rows[0], rows[0]])).toEqual([rows[0], rows[0]]);
  upstream = { cursor: null, items: rows, partial: false };
  await seedHead("personalized", upstream);
  const readHead = async (options = "") => {
    const response = await GET(
      new Request(
        `http://localhost/api/protocols/bluesky/discover?mode=personalized&mixed=1&federated=1${options}`
      )
    );
    expect(response.status).toBe(200);
    const page: DiscoveryPage = await response.json();
    expect(page.items.length).toBeGreaterThan(1);
    return await Promise.all(
      page.items.map((item) =>
        verifyNetworkObservation(
          viewerId,
          item.networkRecommendationToken ?? ""
        )
      )
    );
  };
  try {
    delete process.env.ASM_DISCOVERY_V2;
    process.env.ASM_DISCOVERY_V2_READERS = viewerId;
    await redis.set(key, JSON.stringify(grant), "EX", 60);
    const control = await readHead("&trial=mmr");
    expect(control[0]?.discovery).toBeUndefined();
    process.env.ASM_DISCOVERY_V2 = "internal";
    process.env.ASM_DISCOVERY_V2_READERS = "other";
    const [outside] = await readHead();
    expect(outside?.discovery).toBeUndefined();
    process.env.ASM_DISCOVERY_V2_READERS = viewerId;
    const [prefetch] = await readHead("&prefetch=1");
    expect(prefetch?.discovery).toBeUndefined();
    const assigned = await readHead();
    const arm = assigned[0]?.discovery?.arm;
    expect(["control", "mmr"]).toContain(arm);
    expect(new Set(assigned.map((item) => item.postId))).toEqual(
      new Set(control.map((item) => item.postId))
    );
    for (const [position, observation] of assigned.entries()) {
      expect(observation.discovery).toEqual({
        policy: grant.study,
        arm,
        position,
      });
    }
    const [repeat] = await readHead();
    expect(repeat?.discovery?.arm).toBe(arm);
    await redis.del(key);
    const [revoked] = await readHead();
    expect(revoked?.discovery).toBeUndefined();
    const arms = new Set<string>();
    const cohort = Array.from(
      { length: 16 },
      (_, index) => `synthetic-trial-${index}`
    );
    process.env.ASM_DISCOVERY_V2_READERS = cohort.join(",");
    await Promise.all(
      cohort.map(async (viewer) => {
        const approvalKey = discoveryApprovalKey(viewer);
        keys.add(approvalKey);
        await redis.set(
          approvalKey,
          JSON.stringify({ ...grant, viewer }),
          "EX",
          60
        );
        const trial = await discoveryTrial(
          { ...reader, viewer },
          rows,
          new AbortController().signal
        );
        if (!trial) {
          throw new Error("Expected an approved assignment");
        }
        arms.add(trial.arm);
        expect(trial.items).toEqual(trial.arm === "control" ? rows : ordered);
      })
    );
    expect(arms).toEqual(new Set(["control", "mmr"]));
  } finally {
    if (previousMode === undefined) {
      delete process.env.ASM_DISCOVERY_V2;
    } else {
      process.env.ASM_DISCOVERY_V2 = previousMode;
    }
    if (previousReaders === undefined) {
      delete process.env.ASM_DISCOVERY_V2_READERS;
    } else {
      process.env.ASM_DISCOVERY_V2_READERS = previousReaders;
    }
  }
});
