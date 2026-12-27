import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

import {
  closePrisma,
  recordPromotionObservations,
  consumeRateLimit,
  redis,
  preparationKey,
  saveNetworkPreferences,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import type { DiscoveryPage } from "@asm/protocols/discovery";
import { defaultNetworkPreferences } from "@asm/protocols/discovery";

import type { TrendingItem } from "@/components/home/sidebars/right/trending-actions";
import { mergeTrendingFeed } from "@/components/home/sidebars/right/trending-utils";
import {
  discoveryCacheKey,
  saveDiscoveryHead,
} from "@/lib/protocols/discovery-cache";
import { discoveryTopics } from "@/lib/protocols/recommendations";
import { interestTrendingTopics } from "@/lib/recommendations/interest-trending";
import {
  networkFeedContext,
  networkRegionalLocale,
} from "@/lib/recommendations/network-context";
import * as network from "@/lib/recommendations/network-context";
import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Trending aggregation");
const heads = new Set<string>();
const software = crypto.randomUUID();
const unfocused = crypto.randomUUID();
let session: { user: { id: string } } | null;
let viewer: string;
let ip: string;
let offline = false;
let partial = false;
let globalOffline = false;
let globalItems: TrendingItem[] = [];
let posts: ExternalPost[] = [];
const preferences = defaultNetworkPreferences();
const context = (interests = ["anime"]) => ({
  preferences,
  profile: { authorWeights: {}, tagWeights: {} },
  revision: 1,
  selected: { id: "default", interests, name: "Everyday" },
  topicScope: undefined,
});

const globalRead = mock((_refresh: boolean, _includeBluesky: boolean) =>
  globalOffline
    ? Promise.reject(new Error("all global sources unavailable"))
    : Promise.resolve({ items: globalItems, topAura: [], unavailable: [] })
);
const discovery = mock(
  (
    ..._args: Parameters<
      typeof import("@/lib/protocols/service").readBlueskyDiscovery
    >
  ): Promise<DiscoveryPage> =>
    offline
      ? Promise.reject(new Error("upstream unavailable"))
      : Promise.resolve({ cursor: null, items: posts, partial })
);
const sharedBluesky = mock(() =>
  Promise.resolve(globalItems.filter((item) => item.type === "bluesky_topic"))
);
mock.module("server-only", () => ({}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => Promise.resolve(session),
}));
mock.module("@/lib/protocols/service", () => ({
  readBlueskyDiscovery: discovery,
}));
// Inject the aggregate error at the application boundary. Service-backed coverage
// for the real aggregate is exercised through the sibling route integration file.
mock.module("@/components/home/sidebars/right/trending-actions", () => ({
  fetchBlueskyTrendingTopics: sharedBluesky,
  getTrendingFeed: globalRead,
}));
const nextServer = await import("next/server");
mock.module("next/server", () => ({ ...nextServer, after: () => {} }));
const { GET } = await import("./route");

function request(query = "") {
  return new Request(`https://asm.test/api/recommendations/trending${query}`, {
    headers: { "cf-connecting-ip": ip },
  });
}

function requireViewer() {
  if (!session) {
    throw new Error("A viewer is required");
  }
  return session.user.id;
}

async function seedHead(
  items: ExternalPost[],
  isPartial: boolean,
  mode: "personalized" | "trending" = "personalized"
) {
  const selected = await networkFeedContext(requireViewer(), "default");
  const topics = discoveryTopics(
    selected.profile,
    selected.selected.interests,
    selected.topicScope
  );
  const key = discoveryCacheKey(
    mode,
    networkRegionalLocale(selected, "en"),
    topics
  );
  heads.add(key);
  await saveDiscoveryHead(key, { cursor: null, items, partial: isPartial });
}

async function removeHeads() {
  if (heads.size) {
    await redis.del(...heads);
    heads.clear();
  }
}

beforeEach(async () => {
  viewer = await users.create();
  session = { user: { id: viewer } };
  ip = `198.51.100.${1 + Math.floor(Math.random() * 254)}`;
  await saveNetworkPreferences(
    viewer,
    {
      ...defaultNetworkPreferences(),
      profiles: [
        { id: "default", interests: ["anime"], name: "Everyday" },
        { id: software, interests: ["software"], name: "Software" },
        { id: unfocused, interests: [], name: "Unfocused" },
      ],
    },
    0
  );
  offline = false;
  partial = false;
  globalOffline = false;
  globalItems = [];
  posts = [];
  globalRead.mockClear();
  discovery.mockClear();
  sharedBluesky.mockClear();
});
afterEach(async () => {
  await removeHeads();
  const rateKeys = await redis.keys("ratelimit:sidebar-trending*:*");
  const created = rateKeys.filter(
    (key) => key.includes(viewer) || key.includes(`guest:${ip}:`)
  );
  if (created.length) {
    await redis.del(...created);
  }
  await users.clean();
});
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

function post(id: string, text = "Anime news", tags = ["Anime"]): ExternalPost {
  return {
    author: {
      displayName: "Author",
      handle: "author.test",
      id: `did:plc:${id}`,
      labels: [],
      source: "bluesky",
      upstreamCounts: {},
      url: "https://bsky.app/profile/author.test",
    },
    createdAt: new Date().toISOString(),
    id: `at://did:plc:${id}/app.bsky.feed.post/fixture`,
    indexedAt: new Date().toISOString(),
    labels: [],
    languages: ["en"],
    media: [],
    revision: "cid",
    segments: [{ text }],
    source: "bluesky",
    tags,
    text,
    upstreamCounts: { likes: 20, quotes: 0, replies: 0, reposts: 0 },
    url: "https://bsky.app/profile/author.test/post/one",
  };
}

test("current preferences and avoided topics apply even when the global cache contains unrelated trends", async () => {
  posts = [post("a"), post("b")];
  const response = await GET(request("?profile=default"));
  const data = await response.json();
  expect(response.status).toBe(200);
  expect(data.items[0].topic).toBe("anime");
  expect(globalRead).toHaveBeenCalledWith(false, true);
  await saveNetworkPreferences(
    requireViewer(),
    {
      ...defaultNetworkPreferences(),
      avoidedTopics: ["anime"],
    },
    1
  );
  const avoidedResponse = await GET(request());
  const avoidedData = await avoidedResponse.json();
  expect(avoidedData.items).toEqual([]);
});

test("another active profile cannot inherit the previous profile's topics", async () => {
  posts = [post("anime"), post("software", "Software release", ["software"])];
  const response = await GET(request(`?profile=${software}`));
  const data = await response.json();
  expect(data.items.map((item: { topic: string }) => item.topic)).toEqual([
    "software",
  ]);
});

test("warm feed evidence avoids another upstream read, and failures preserve independent sources", async () => {
  posts = [post("a")];
  await seedHead(posts, false);
  const warmResponse = await GET(request());
  const warmData = await warmResponse.json();
  expect(warmData.items).toHaveLength(1);
  expect(discovery).not.toHaveBeenCalled();
  await removeHeads();
  offline = true;
  const failedResponse = await GET(request());
  const failedData = await failedResponse.json();
  expect(failedData.unavailable).toContain("bluesky");
});

test("public topics matching the active profile survive a discovery outage", async () => {
  offline = true;
  globalItems = [
    {
      displayName: "Anime",
      source: "bluesky",
      topic: "anime",
      type: "bluesky_topic",
    },
    {
      displayName: "Politics",
      source: "bluesky",
      topic: "politics",
      type: "bluesky_topic",
    },
  ];
  const response = await GET(request());
  expect(response.status).toBe(200);
  const data = await response.json();
  expect(data.items).toEqual([globalItems[0]]);
});

test("ASM trends and the independent Bluesky request never wait on each other", async () => {
  session = null;
  globalItems = [{ count: 4, hashtag: "#asm", type: "hashtag" }];
  const native = await GET(request("?part=asm"));
  expect(native.status).toBe(200);
  expect(await native.json()).toMatchObject({ items: globalItems });
  expect(globalRead).toHaveBeenCalledWith(false, false);
  expect(discovery).not.toHaveBeenCalled();
  expect(sharedBluesky).not.toHaveBeenCalled();

  globalRead.mockClear();
  globalItems = [
    {
      displayName: "Anime",
      source: "bluesky",
      topic: "anime",
      type: "bluesky_topic",
    },
  ];
  const external = await GET(request("?part=bluesky"));
  expect(external.status).toBe(200);
  expect(await external.json()).toMatchObject({ items: globalItems });
  expect(globalRead).not.toHaveBeenCalled();
});

test("guest discovery stays global and excessive refreshes retain a retry boundary", async () => {
  session = null;
  const guestResponse = await GET(request());
  expect(guestResponse.status).toBe(200);
  expect(globalRead).toHaveBeenCalledWith(false, true);
  const identifier = `guest:${ip}`;
  for (let i = 0; i < 9; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- fill the same fixed window sequentially
    await consumeRateLimit({
      bucket: "sidebar-trending",
      identifier,
      limit: 10,
      windowSeconds: 60,
    });
  }
  const response = await GET(request("?refresh=1"));
  expect(response.status).toBe(429);
  expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
});

test.each([false, true])(
  "partial discovery keeps earlier topics without duplicating refreshed topics (cached=%s)",
  async (useCache) => {
    partial = true;
    posts = [post("new")];
    if (useCache) {
      await seedHead(posts, true);
    }
    const response = await GET(request());
    const fresh = await response.json();
    expect(fresh.unavailable).toContain("bluesky");
    const previous = {
      items: interestTrendingTopics(
        [
          post("old", "Anime fans love Naruto", ["Naruto"]),
          post("other", "Anime news about Naruto", ["Naruto"]),
        ],
        context()
      ),
      topAura: [],
      unavailable: [],
    };
    const merged = mergeTrendingFeed(previous, fresh);
    expect(
      merged.items.map((item) =>
        item.type === "bluesky_topic" ? item.topic : item.type
      )
    ).toEqual(["anime", "naruto"]);
    expect(merged.items[0]).toEqual(fresh.items[0]);
    posts = [];
    if (useCache) {
      await removeHeads();
    }
    const emptyResponse = await GET(request());
    const emptyPartial = await emptyResponse.json();
    expect(mergeTrendingFeed(previous, emptyPartial).items).toEqual(
      previous.items
    );
  }
);

test.each([false, true])(
  "failure of the only requested global branch returns a retryable error (guest=%s)",
  async (guest) => {
    if (guest) {
      session = null;
    }
    globalOffline = true;
    const response = await GET(request(`?profile=${unfocused}`));
    expect(response.status).toBe(503);
    const data = await response.json();
    expect(data.error).toBe("Trending is temporarily unavailable");
    expect(discovery).not.toHaveBeenCalled();
  }
);

test("healthy empty global results are successful, and personalized topics survive a global outage", async () => {
  session = null;
  const empty = await GET(request());
  expect(empty.status).toBe(200);
  session = { user: { id: viewer } };
  globalOffline = true;
  posts = [post("healthy")];
  const response = await GET(request());
  const data = await response.json();
  expect(response.status).toBe(200);
  expect(data.items[0].topic).toBe("anime");
  expect(data.unavailable).toEqual(["hashtags", "mentions", "aura"]);
});

test.each(["graph", "persona", "deep"])(
  "related %s evidence and matching global trends survive a focused page outage",
  async (source) => {
    const viewerContext = await networkFeedContext(requireViewer(), "default");
    if (!("persona" in viewerContext)) {
      throw new Error("Expected a signed-in profile");
    }
    const neighbors = ["animation", "cosplay", "gaming"];
    const direct = source === "graph" ? neighbors : [];
    const readContext = spyOn(network, "networkFeedContext").mockResolvedValue({
      ...viewerContext,
      directNeighbors:
        source === "deep"
          ? ["ceramics", "drawing", "fashion", "music", "theater", ...neighbors]
          : direct,
      scopedNeighbors: source === "persona" ? neighbors : [],
      topicScope: undefined,
      profile: { authorWeights: {}, tagWeights: {} },
      persona: {
        ...viewerContext.persona,
        relatedInterests: ["politics"],
      },
    });
    try {
      const key = discoveryCacheKey(
        "personalized",
        networkRegionalLocale(viewerContext, "en"),
        neighbors
      );
      heads.add(key);
      await saveDiscoveryHead(key, {
        cursor: null,
        items: [
          post("a", "Animation awards", []),
          post("b", "Animation festival", []),
        ],
        partial: false,
      });
      offline = true;
      globalItems = ["Cosplay", "Animation", "Politics"].map((topic) => ({
        displayName: topic,
        source: "bluesky",
        topic,
        type: "bluesky_topic",
      }));
      const response = await GET(request("?part=bluesky"));
      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data.items.map((row: { topic: string }) => row.topic)).toEqual([
        "animation",
        "Cosplay",
      ]);
      expect(data.unavailable).toContain("bluesky");
      expect(discovery).toHaveBeenCalledTimes(source === "deep" ? 2 : 1);
    } finally {
      readContext.mockRestore();
    }
  }
);

test.each(["primary", "related"])(
  "prepared Trending preserves incomplete %s evidence without another request",
  async (source) => {
    const { discoveryActivity, prepareDiscovery } =
      await import("@/lib/protocols/prepared-discovery");
    const current = await networkFeedContext(viewer, "default");
    if (!("persona" in current)) {
      throw new Error("Expected a signed-in profile");
    }
    const selected = { ...current, directNeighbors: ["animation"] };
    const activity = discoveryActivity(
      viewer,
      selected,
      networkRegionalLocale(selected, "en"),
      "all"
    );
    const key = `${preparationKey(activity)}:bluesky`;
    heads.add(key);
    heads.add(`${key}:lease`);
    const prefix = "asm:protocols:{inventory:v2}";
    const item = post("prepared");
    const readContext = spyOn(network, "networkFeedContext").mockResolvedValue(
      selected
    );
    const environment = {
      ASM_SCHEDULER_URL: process.env.ASM_SCHEDULER_URL,
      ASM_SCHEDULER_TOKEN: process.env.ASM_SCHEDULER_TOKEN,
      ASM_FEED_REFRESH: process.env.ASM_FEED_REFRESH,
    };
    try {
      process.env.ASM_SCHEDULER_URL = "http://127.0.0.1:19116";
      process.env.ASM_SCHEDULER_TOKEN = crypto.randomUUID();
      process.env.ASM_FEED_REFRESH = "1";
      await redis.hset(`${prefix}:posts`, item.id, JSON.stringify(item));
      await redis.zadd(`${prefix}:time`, Date.now(), item.id);
      discovery.mockResolvedValueOnce({
        items: [item],
        partial: source === "primary",
        cursor: null,
      });
      offline = source === "related";
      expect(await prepareDiscovery(activity)).toBe(true);
      expect(discovery.mock.calls.length).toBeGreaterThan(1);
      discovery.mockClear();
      const response = await GET(request("?part=bluesky"));
      const data = await response.json();
      expect(data.items[0].topic).toBe("anime");
      expect(data.unavailable).toContain("bluesky");
      expect(discovery).not.toHaveBeenCalled();
    } finally {
      readContext.mockRestore();
      for (const [name, value] of Object.entries(environment)) {
        if (value === undefined) {
          Reflect.deleteProperty(process.env, name);
        } else {
          process.env[name] = value;
        }
      }
      await redis.zrem(`${prefix}:time`, item.id);
      await redis.hdel(`${prefix}:posts`, item.id);
    }
  }
);

test("sidebar merges independent warm Trending and personalized evidence without double counting", async () => {
  const shared = post("shared", "Anime festival", ["festival"]);
  const next = post("next", "Anime festival", ["festival"]);
  await seedHead([shared], false);
  await seedHead([shared, next], false, "trending");
  const response = await GET(request("?part=bluesky"));
  const data = await response.json();
  expect(discovery).not.toHaveBeenCalled();
  expect(data.items.map((item: { topic: string }) => item.topic)).toEqual([
    "anime",
    "festival",
  ]);
  expect(data.items[0].description).toBe(
    "2 popular posts in recent recommendations"
  );
});

test("a quiet personalized head cannot mask Trending and its single inventory continuation", async () => {
  await seedHead(
    [
      {
        ...post("quiet"),
        upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
      },
    ],
    false
  );
  const cursor = crypto.randomUUID();
  const first = post("first", "Anime convention", ["convention"]);
  discovery.mockResolvedValueOnce({ items: [first], partial: false, cursor });
  discovery.mockResolvedValueOnce({
    items: [first, post("second", "Anime convention", ["convention"])],
    partial: false,
    cursor: crypto.randomUUID(),
  });
  const response = await GET(request("?part=bluesky"));
  const data = await response.json();
  expect(
    discovery.mock.calls.map((call) => [call[0], call[1], call[8]])
  ).toEqual([
    ["trending", undefined, false],
    ["trending", cursor, true],
  ]);
  expect(data.items.map((item: { topic: string }) => item.topic)).toEqual([
    "anime",
    "convention",
  ]);
  expect(data.items[0].description).toBe(
    "2 popular posts in recent recommendations"
  );
});

test.each([false, true])(
  "sidebar evidence excludes local pitches and model-suppressed images (cached=%s)",
  async (cached) => {
    const commercial = post(crypto.randomUUID(), "Anime festival", [
      "festival",
    ]);
    commercial.media = [
      { type: "image", alt: "Poster", url: "https://example.org/poster.jpg" },
    ];
    await recordPromotionObservations([
      {
        post: commercial,
        model: {
          commercial: 0.99,
          solicitation: 0.99,
          creative: 0.99,
          editorial: 0.01,
        },
      },
    ]);
    posts = [
      post("clean", "Anime festival", ["festival"]),
      commercial,
      post("ad", "Anime prints. DM to order", ["festival"]),
    ];
    if (cached) {
      await seedHead(posts, false, "trending");
    }
    const response = await GET(request("?part=bluesky"));
    const data = await response.json();
    expect(data.items).toHaveLength(1);
    expect(data.items[0].description).toBe(
      "1 popular post in recent recommendations"
    );
  }
);
