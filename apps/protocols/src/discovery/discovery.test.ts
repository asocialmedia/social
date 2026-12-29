// Async fixtures preserve the public client promise contract.
// oxlint-disable require-await, promise/avoid-new, no-await-in-loop
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";

import { BlueskyClient } from "@asm/protocols/bluesky";
import { ProtocolError } from "@asm/protocols/contracts";
import type { ExternalPost } from "@asm/protocols/contracts";

import { BlueskyDiscovery } from "./discovery";
import {
  matchesDiscoveryLanguage,
  regionalRelevance,
  isFreshDiscoveryPost,
} from "./discovery-relevance";
import { MemoryDiscoveryStore } from "./discovery-store";

const fixtureTime = Date.now();

test("ordinary discovery recovers a denied search cursor with a date window", async () => {
  const windows: { since?: string; until?: string }[] = [];
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getProfile: async () => profile,
    searchPosts: async (_query, _sort, options) => {
      if (options?.cursor) {
        throw new ProtocolError("restricted", "Denied cursor");
      }
      if (options?.until) {
        windows.push(options);
        return {
          cursor: null,
          items: [{ ...post(2), text: "Anime discussion" }],
        };
      }
      return {
        cursor: "denied",
        items: [{ ...post(1), text: "Anime discussion" }],
      };
    },
  });
  const head = await discovery.read("personalized", undefined, "en", ["anime"]);
  const denied = await discovery.read(
    "personalized",
    head.cursor ?? undefined,
    "en",
    ["anime"]
  );
  const recovered = await discovery.read(
    "personalized",
    denied.cursor ?? undefined,
    "en",
    ["anime"]
  );
  expect(windows).toHaveLength(1);
  expect(windows[0]?.since).toBeDefined();
  expect(windows[0]?.until).toBeDefined();
  expect(recovered.items.map((item) => item.id)).toEqual([post(2).id]);
});
function defaultDiscoveryScope(version: string) {
  return createHash("sha256")
    .update(JSON.stringify([version, undefined, false]))
    .digest("hex")
    .slice(0, 16);
}

function post(index: number, did = "did:web:example.test"): ExternalPost {
  return {
    author: {
      displayName: "Example",
      handle: "example.test",
      id: did,
      labels: [],
      source: "bluesky",
      upstreamCounts: {},
      url: "https://bsky.app/profile/example.test",
    },
    createdAt: new Date(fixtureTime - index * 1000).toISOString(),
    id: `at://${did}/app.bsky.feed.post/${index}`,
    indexedAt: "2026-10-16T00:00:00.000Z",
    labels: [],
    languages: [],
    media: [],
    revision: "cid",
    segments: [{ text: "Example" }],
    source: "bluesky",
    text: "Example",
    upstreamCounts: { likes: 10, quotes: 0, replies: 0, reposts: 0 },
    url: "https://bsky.app/profile/example.test/post/example",
  };
}
const profile = post(0).author;

test("discovery expires old recommendations and rejects malformed/future timestamps", () => {
  const now = Date.now();
  const boundary = now - 92 * 86_400_000;
  const eligible = (time: number) =>
    isFreshDiscoveryPost(
      { ...post(0), createdAt: new Date(time).toISOString() },
      now
    );
  expect(eligible(boundary)).toBe(true);
  expect(eligible(boundary - 1)).toBe(false);
  expect(eligible(now + 120_000)).toBe(false);
  expect(isFreshDiscoveryPost({ ...post(0), createdAt: "invalid" }, now)).toBe(
    false
  );
});

function videoPost(index: number): ExternalPost {
  return {
    ...post(index),
    media: [
      {
        alt: "Clip",
        type: "video",
        url: "https://video.bsky.app/playlist.m3u8",
      },
    ],
  };
}

test("video discovery pages past text results and isolates its cursor from the regular feed", async () => {
  const discovery = new BlueskyDiscovery(
    {
      allowsRecommendations: async () => true,
      getAuthorFeed: async () => ({ cursor: null, items: [] }),
      getFeed: async (_uri, options) =>
        options?.cursor
          ? { cursor: null, items: [videoPost(2), post(3)] }
          : { cursor: "more", items: [post(1)] },
      getProfile: async () => profile,
    },
    ["at://did:plc:source/app.bsky.feed.generator/video"]
  );
  const regular = await discovery.read("latest");
  expect(regular.items.map((item) => item.id)).toEqual([post(1).id]);
  const videos = await discovery.read("latest", undefined, "", [], "video");
  expect(videos.items.map((item) => item.id)).toEqual([post(2).id]);
  const regularAgain = await discovery.read("latest");
  expect(regularAgain.items).toEqual(regular.items);
  await expect(
    discovery.read("latest", regular.cursor ?? undefined, "", [], "video")
  ).rejects.toMatchObject({ code: "invalid_input" });
});

test("video catalogs prioritize declared video feeds and retain topic discovery", async () => {
  const queries: (string | undefined)[] = [];
  const sources: string[] = [];
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getFeed: async (uri) => {
      sources.push(uri);
      return { cursor: null, items: [videoPost(sources.length)] };
    },
    getProfile: async () => profile,
    getSuggestedFeeds: async (options) => {
      queries.push(options?.query);
      return {
        cursor: null,
        items:
          options?.query === "video"
            ? Array.from({ length: 6 }, (_, index) => ({
                contentMode:
                  index === 5
                    ? "app.bsky.feed.defs#contentModeVideo"
                    : undefined,
                displayName: `Feed ${index}`,
                uri: `at://did:plc:source/app.bsky.feed.generator/feed${index}`,
              }))
            : [
                {
                  displayName: "Topic",
                  uri: "at://did:plc:source/app.bsky.feed.generator/topic",
                },
              ],
      };
    },
  });
  await discovery.read("personalized", undefined, "", ["science"], "video");
  expect(queries).toEqual(["video", "science"]);
  expect(sources[0]).toEndWith("topic");
  expect(sources[1]).toEndWith("feed5");
  expect(sources.some((uri) => uri.endsWith("topic"))).toBe(true);
});

test("background head refresh keeps the old head and every continuation readable", async () => {
  let refreshing = false;
  const pending = Promise.withResolvers<undefined>();
  const started = Promise.withResolvers<undefined>();
  const discovery = new BlueskyDiscovery(
    {
      allowsRecommendations: async () => true,
      getAuthorFeed: async () => {
        if (refreshing) {
          started.resolve();
          await pending.promise;
        }
        return {
          cursor: null,
          items: Array.from({ length: 30 }, (_, index) =>
            post(index + (refreshing ? 100 : 0))
          ),
        };
      },
      getProfile: async () => profile,
    },
    ["one"]
  );
  const first = await discovery.read("latest", undefined, "en");
  refreshing = true;
  const refresh = discovery.refreshHead("latest", "en", []);
  await started.promise;
  const during = await discovery.read("latest", undefined, "en");
  expect(during.items.map((item) => item.id)).toEqual(
    first.items.map((item) => item.id)
  );
  expect(during.cursor).toBe(first.cursor);
  pending.resolve();
  await refresh;
  const after = await discovery.read("latest", undefined, "en");
  expect(after.items[0]?.id).not.toBe(first.items[0]?.id);
  const continuation = await discovery.read(
    "latest",
    first.cursor ?? undefined,
    "en"
  );
  expect(continuation.items.length).toBeGreaterThan(0);
});

test("a stalled locale does not queue unrelated discovery", async () => {
  const stalled = Promise.withResolvers<undefined>();
  const started = Promise.withResolvers<undefined>();
  const discovery = new BlueskyDiscovery(
    {
      allowsRecommendations: async () => true,
      getAuthorFeed: async () => ({ cursor: null, items: [] }),
      getFeed: async (_feed, options) => {
        if (options?.language === "en-IN") {
          started.resolve();
          await stalled.promise;
        }
        return { cursor: null, items: [post(1)] };
      },
      getProfile: async () => profile,
    },
    ["at://did:plc:source/app.bsky.feed.generator/feed"]
  );
  const slow = discovery.read("latest", undefined, "en-IN");
  await started.promise;
  const fast = await discovery.read("latest", undefined, "en-GB");
  expect(fast.items).toHaveLength(1);
  stalled.resolve();
  const recovered = await slow;
  expect(recovered.items).toHaveLength(1);
});

test("fresh heads avoid a redundant post read but buffered continuations revalidate", async () => {
  let reads = 0;
  const items = Array.from({ length: 30 }, (_, index) => post(index));
  const discovery = new BlueskyDiscovery(
    {
      allowsRecommendations: async () => true,
      getAuthorFeed: async () => ({ cursor: null, items }),
      getPosts: async (uris) => {
        reads += 1;
        return items.filter(
          (item) => uris.includes(item.id) && item.id !== post(20).id
        );
      },
      getProfile: async () => profile,
    },
    ["one"]
  );
  const head = await discovery.read("latest");
  expect(reads).toBe(0);
  const next = await discovery.read("latest", head.cursor ?? undefined);
  expect(reads).toBe(1);
  expect(next.items.some((item) => item.id === post(20).id)).toBe(false);
});

test("language matching trusts explicit tags and detects long untagged text", () => {
  expect(
    matchesDiscoveryLanguage(
      { ...post(0), languages: ["es"], text: "Hola" },
      "en-IN"
    )
  ).toBe(false);
  expect(
    matchesDiscoveryLanguage({ ...post(0), languages: ["en-US"] }, "en-IN")
  ).toBe(true);
  expect(
    matchesDiscoveryLanguage({ ...post(0), languages: ["es"] }, "all")
  ).toBe(true);
  expect(
    matchesDiscoveryLanguage(
      {
        ...post(0),
        text: "The weather is beautiful today and we are going to take a long walk along the river with our friends and family.",
      },
      "en-IN"
    )
  ).toBe(true);
  expect(
    matchesDiscoveryLanguage(
      {
        ...post(0),
        text: "Bonjour tout le monde, nous sommes très heureux de partager cette nouvelle journée avec nos amis et notre famille dans cette belle ville.",
      },
      "en-IN"
    )
  ).toBe(false);
  expect(
    regionalRelevance(
      {
        ...post(0),
        text: "Bengaluru and Mumbai are hosting this year's event.",
      },
      "en-IN"
    )
  ).toBeGreaterThan(
    regionalRelevance({ ...post(1), text: "A beautiful day" }, "en-IN")
  );
});

test("a coherent caption outweighs a default declaration while short quoted fragments do not", () => {
  const text =
    "Dzisiaj wybraliśmy się na spacer nad rzekę i rozmawialiśmy o tym, co będziemy robić w przyszłym tygodniu.";
  const original = { ...post(0), languages: ["en"], text };
  expect(matchesDiscoveryLanguage(original, "en-IN")).toBe(false);
  expect(
    matchesDiscoveryLanguage({ ...original, text: "Dzisiaj nad rzeką" }, "en")
  ).toBe(true);
  expect(
    matchesDiscoveryLanguage({ ...original, languages: ["pl", "en"] }, "pl-PL")
  ).toBe(true);
});

test("language caches and continuation cursors remain separate", async () => {
  const items = Array.from({ length: 50 }, (_, index) => ({
    ...post(index),
    languages: [index < 25 ? "en" : "es"],
  }));
  const discovery = new BlueskyDiscovery(
    {
      allowsRecommendations: async () => true,
      getAuthorFeed: async () => ({ cursor: null, items }),
      getProfile: async () => profile,
    },
    ["one"]
  );
  const english = await discovery.read("latest", undefined, "en-IN");
  const spanish = await discovery.read("latest", undefined, "es-ES");
  expect(english.items).toHaveLength(20);
  expect(english.items.every((item) => item.languages.includes("en"))).toBe(
    true
  );
  expect(spanish.items.every((item) => item.languages.includes("es"))).toBe(
    true
  );
  await expect(
    discovery.read("latest", english.cursor ?? undefined, "es-ES")
  ).rejects.toMatchObject({ code: "invalid_input" });
  const next = await discovery.read(
    "latest",
    english.cursor ?? undefined,
    "en-IN"
  );
  expect(next.items).toHaveLength(5);
});

test("a thousand simultaneous readers share one discovery refresh", async () => {
  let calls = 0;
  const discovery = new BlueskyDiscovery(
    {
      allowsRecommendations: async () => true,
      getAuthorFeed: async () => {
        calls += 1;
        return { cursor: null, items: [post(1)] };
      },
      getProfile: async () => profile,
    },
    ["one"]
  );
  const pages = await Promise.all(
    Array.from({ length: 1000 }, () => discovery.read("latest"))
  );
  expect(calls).toBe(1);
  expect(pages.every((page) => page.items.length === 1)).toBe(true);
  pages[0]?.items.pop();
  expect(pages[1]?.items).toHaveLength(1);
});

test("replicas share refresh ownership and accept each other's continuations", async () => {
  let calls = 0;
  const store = new MemoryDiscoveryStore();
  const client = {
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => {
      calls += 1;
      return {
        cursor: null,
        items: Array.from({ length: 30 }, (_, index) => post(index)),
      };
    },
    getProfile: async () => profile,
  };
  const first = new BlueskyDiscovery(client, ["one"], { store });
  const second = new BlueskyDiscovery(client, ["one"], { store });
  const [page, concurrent] = await Promise.all([
    first.read("latest"),
    second.read("latest"),
  ]);
  expect(calls).toBe(1);
  expect(concurrent).toEqual(page);
  expect(page.cursor).toBeTruthy();
  const next = await second.read("latest", page.cursor ?? undefined);
  expect(next.items).toHaveLength(10);
  expect(
    new Set([...page.items, ...next.items].map((item) => item.id)).size
  ).toBe(30);
});

test("stalled discovery times out and a later read recovers", async () => {
  let healthy = false;
  const discovery = new BlueskyDiscovery(
    {
      allowsRecommendations: async () => true,
      getAuthorFeed: async () => ({ cursor: null, items: [post(1)] }),
      getProfile: () =>
        healthy ? Promise.resolve(profile) : new Promise(() => {}),
    },
    ["one"],
    { timeoutMs: 20 }
  );
  await expect(discovery.read("latest")).rejects.toMatchObject({
    code: "unavailable",
  });
  healthy = true;
  const recovered = await discovery.read("latest");
  expect(recovered.items).toHaveLength(1);
});

test("a stalled generator cannot discard a healthy page at the overall deadline", async () => {
  const discovery = new BlueskyDiscovery(
    {
      allowsRecommendations: async () => true,
      getAuthorFeed: async () => ({ cursor: null, items: [] }),
      getFeed: (uri) =>
        uri.endsWith("stalled")
          ? new Promise(() => {})
          : Promise.resolve({ cursor: null, items: [post(1)] }),
      getProfile: async () => profile,
    },
    [
      "at://did:plc:source/app.bsky.feed.generator/stalled",
      "at://did:plc:source/app.bsky.feed.generator/healthy",
    ],
    { sourceTimeoutMs: 20, timeoutMs: 500 }
  );
  const page = await discovery.read("trending");
  expect(page.items.map((item) => item.id)).toEqual([post(1).id]);
  expect(page.partial).toBe(true);
});

test("continuations retain unconsumed source posts and deduplicate original records", async () => {
  const client = {
    allowsRecommendations: async () => true,
    getAuthorFeed: async (actor: string) => ({
      cursor: null,
      items: Array.from({ length: 20 }, (_, index) =>
        post(index * 2 + (actor === "one" ? 0 : 1))
      ),
    }),
    getProfile: async () => profile,
  };
  const discovery = new BlueskyDiscovery(client, ["one", "two"]);
  const first = await discovery.read("latest");
  expect(first.items).toHaveLength(20);
  expect(first.cursor).toBeTruthy();
  const next = await discovery.read("latest", first.cursor ?? undefined);
  expect(next.items).toHaveLength(20);
  expect(
    new Set([...first.items, ...next.items].map((item) => item.id)).size
  ).toBe(40);
  expect(next.cursor).toBeNull();
  const replay = await discovery.read("latest", first.cursor ?? undefined);
  expect(replay.items.map((item) => item.id)).toEqual(
    next.items.map((item) => item.id)
  );
});

test("ranked discovery honors opt-outs and latest remains chronological", async () => {
  const discovery = new BlueskyDiscovery(
    {
      allowsRecommendations: async () => false,
      getAuthorFeed: async () => ({ cursor: null, items: [post(1)] }),
      getProfile: async () => profile,
    },
    ["one"]
  );
  const personalized = await discovery.read("personalized");
  const trending = await discovery.read("trending");
  const latest = await discovery.read("latest");
  expect(personalized.items).toEqual([]);
  expect(trending.items).toEqual([]);
  expect(latest.items).toHaveLength(1);
});

test("one failed source does not hide healthy sources or persist anything", async () => {
  const discovery = new BlueskyDiscovery(
    {
      allowsRecommendations: async () => true,
      getAuthorFeed: async (actor: string) => {
        if (actor === "bad") {
          throw new Error("down");
        }
        return { cursor: null, items: [post(1)] };
      },
      getProfile: async () => profile,
    },
    ["bad", "good"]
  );
  const page = await discovery.read("latest");
  expect(page.partial).toBe(true);
  expect(page.items).toHaveLength(1);
  await expect(discovery.read("latest", "missing")).rejects.toMatchObject({
    code: "invalid_input",
  });
});

test("visibility lookup distinguishes no declaration from an outage", async () => {
  const missing = new BlueskyClient({
    fetch: async (url) =>
      url.includes("app.bsky.actor.getProfile")
        ? Response.json({ did: profile.id, handle: "fixture.test" })
        : Response.json({ error: "RecordNotFound" }, { status: 400 }),
  });
  expect(await missing.allowsRecommendations(profile.id)).toBe(true);
  const hidden = new BlueskyClient({
    fetch: async (url) =>
      url.includes("app.bsky.actor.getProfile")
        ? Response.json({ did: profile.id, handle: "fixture.test" })
        : Response.json({
            uri: `at://${profile.id}/app.bsky.actor.contentVisibilityDeclaration/self`,
            value: { hideFromAlgorithmicRecommendations: true },
          }),
  });
  expect(await hidden.allowsRecommendations(profile.id)).toBe(false);
  const offline = new BlueskyClient({
    fetch: async () => new Response("", { status: 503 }),
  });
  await expect(offline.allowsRecommendations(profile.id)).rejects.toMatchObject(
    { code: "unavailable" }
  );
});

const publicFeed =
  "at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/whats-hot";

test("default discovery resolves live catalog feeds without restricting publishers", async () => {
  const requested: string[] = [];
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getFeed: async (feed) => {
      requested.push(feed);
      return {
        cursor: null,
        items: Array.from({ length: 30 }, (_, index) =>
          post(index, `did:web:person${index}.test`)
        ),
      };
    },
    getProfile: async () => profile,
    getSuggestedFeeds: async () => ({
      cursor: null,
      items: [{ displayName: "Live feed", uri: publicFeed }],
    }),
  });
  const page = await discovery.read("latest");
  expect(requested).toEqual([publicFeed]);
  expect(page.items).toHaveLength(20);
  expect(new Set(page.items.map((item) => item.author.id)).size).toBe(20);
});

test("a frequent author cannot bury other authors, and deferred posts survive continuation", async () => {
  const feedItems = [
    ...Array.from({ length: 20 }, (_, index) => post(index)),
    ...Array.from({ length: 30 }, (_, index) =>
      post(index + 20, `did:web:person${index}.test`)
    ),
  ];
  const discovery = new BlueskyDiscovery(
    {
      allowsRecommendations: async () => true,
      getAuthorFeed: async () => ({ cursor: null, items: [] }),
      getFeed: async () => ({ cursor: null, items: feedItems }),
      getProfile: async () => profile,
    },
    [publicFeed]
  );
  const first = await discovery.read("latest");
  expect(new Set(first.items.map((item) => item.author.id)).size).toBe(20);
  expect(
    first.items.filter((item) => item.author.id === profile.id)
  ).toHaveLength(1);
  expect(first.items.map((item) => item.createdAt)).toEqual(
    first.items
      .map((item) => item.createdAt)
      .toSorted()
      .toReversed()
  );
  const second = await discovery.read("latest", first.cursor ?? undefined);
  const third = await discovery.read("latest", second.cursor ?? undefined);
  const all = [...first.items, ...second.items, ...third.items];
  expect(all).toHaveLength(50);
  expect(new Set(all.map((item) => item.id)).size).toBe(50);
  expect(third.cursor).toBeNull();
});

test("generator pagination keeps upstream cursors opaque and does not repeat posts", async () => {
  const cursors: (string | undefined)[] = [];
  const discovery = new BlueskyDiscovery(
    {
      allowsRecommendations: async () => true,
      getAuthorFeed: async () => ({ cursor: null, items: [] }),
      getFeed: async (_feed, options) => {
        cursors.push(options?.cursor);
        return options?.cursor
          ? { cursor: null, items: [post(1), post(2)] }
          : { cursor: "upstream-private-cursor", items: [post(1)] };
      },
      getProfile: async () => profile,
    },
    [publicFeed]
  );
  const first = await discovery.read("latest");
  expect(first.cursor).not.toBe("upstream-private-cursor");
  const second = await discovery.read("latest", first.cursor ?? undefined);
  expect(cursors).toEqual([undefined, "upstream-private-cursor"]);
  expect(second.items.map((item) => item.id)).toEqual([post(2).id]);
});

test("generator candidates respect recommendation opt-outs in every display mode and bound policy reads", async () => {
  let active = 0;
  let peak = 0;
  const client = {
    allowsRecommendations: async (author: string) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => {
        setTimeout(resolve, 1);
      });
      active -= 1;
      if (author === "did:web:person2.test") {
        throw new Error("policy unavailable");
      }
      return author !== "did:web:person1.test";
    },
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getFeed: async () => ({
      cursor: null,
      items: Array.from({ length: 15 }, (_, index) =>
        post(index, `did:web:person${index}.test`)
      ),
    }),
    getProfile: async () => profile,
  };
  const discovery = new BlueskyDiscovery(client, [publicFeed]);
  for (const mode of ["latest", "trending", "personalized"] as const) {
    const page = await discovery.read(mode);
    expect(page.items).toHaveLength(13);
    expect(
      page.items.some((item) =>
        ["did:web:person1.test", "did:web:person2.test"].includes(
          item.author.id
        )
      )
    ).toBe(false);
    expect(page.partial).toBe(true);
  }
  expect(peak).toBe(6);
});

test("trending ranks fresh engagement among distinct authors", async () => {
  const items = [post(5, "did:web:first.test"), post(1, "did:web:second.test")];
  const discovery = new BlueskyDiscovery(
    {
      allowsRecommendations: async () => true,
      getAuthorFeed: async () => ({ cursor: null, items: [] }),
      getFeed: async () => ({ cursor: null, items }),
      getProfile: async () => profile,
    },
    [publicFeed]
  );
  const page = await discovery.read("trending");
  expect(page.items.map((item) => item.id)).toEqual(
    items.toReversed().map((item) => item.id)
  );
});

test("quiet sources are paged past before selecting Trending candidates", async () => {
  const quiet = {
    ...post(1),
    upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
  };
  let reads = 0;
  const discovery = new BlueskyDiscovery(
    {
      allowsRecommendations: async () => true,
      getAuthorFeed: async () => ({ cursor: null, items: [] }),
      getFeed: async () => {
        reads += 1;
        return reads === 1
          ? { cursor: "older-popular-posts", items: [quiet] }
          : { cursor: null, items: [post(2)] };
      },
      getProfile: async () => profile,
    },
    [publicFeed]
  );
  const page = await discovery.read("trending");
  expect(reads).toBe(2);
  expect(page.items.map((item) => item.id)).toEqual([post(2).id]);
});

test("personalized sources search the live corpus and cursors stay bound to their interests", async () => {
  const searches: string[] = [];
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getFeed: async () => ({
      cursor: null,
      items: [post(9, "did:web:general.test")],
    }),
    getProfile: async () => profile,
    getSuggestedFeeds: async () => ({
      cursor: "next-catalog",
      items: [{ displayName: "Live channel", uri: publicFeed }],
    }),
    searchPosts: async (query) => {
      searches.push(query);
      return {
        cursor: "next-search",
        items: [
          { ...post(1, "did:web:space.test"), text: "Astronomy discoveries" },
        ],
      };
    },
  });
  const page = await discovery.read("personalized", undefined, "en", [
    "astronomy",
  ]);
  expect(searches).toEqual(["astronomy"]);
  expect(page.items[0]?.author.id).toBe("did:web:space.test");
  expect(page.cursor).not.toBeNull();
  await expect(
    discovery.read("personalized", page.cursor ?? undefined, "en", [
      "gardening",
    ])
  ).rejects.toMatchObject({ code: "invalid_input" });
});

test("a cold focused feed bypasses slow global catalogs and preserves search pagination", async () => {
  let catalogReads = 0;
  const cursors: (string | undefined)[] = [];
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getFeed: async () => ({
      cursor: null,
      items: [{ ...post(3), text: "Astronomy telescope tutorial" }],
    }),
    getProfile: async () => profile,
    getSuggestedFeeds: async () => {
      catalogReads += 1;
      return {
        cursor: null,
        items: [{ displayName: "Astronomy channel", uri: publicFeed }],
      };
    },
    searchPosts: async (_query, _sort, options) => {
      cursors.push(options?.cursor);
      return {
        cursor: options?.cursor ? null : "next-search",
        items: [
          { ...post(options?.cursor ? 2 : 1), text: "Astronomy discoveries" },
        ],
      };
    },
  });
  const head = await discovery.read("personalized", undefined, "en", [
    "astronomy",
  ]);
  expect(head.items).toHaveLength(1);
  const tail = await discovery.read(
    "personalized",
    head.cursor ?? undefined,
    "en",
    ["astronomy"]
  );
  expect(tail.items[0]?.id).not.toBe(head.items[0]?.id);
  expect(tail.cursor).toBeTruthy();
  expect(catalogReads).toBe(0);
  expect(cursors).toEqual([undefined, "next-search"]);
  const fallback = await discovery.read(
    "personalized",
    tail.cursor ?? undefined,
    "en",
    ["astronomy"]
  );
  expect(fallback.items[0]?.id).toBe(post(3).id);
  expect(catalogReads).toBeGreaterThan(0);
});

test("video discovery searches chosen interests instead of relying only on general video feeds", async () => {
  const searches: string[] = [];
  const sorts: string[] = [];
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getFeed: async () => ({ cursor: null, items: [videoPost(9)] }),
    getProfile: async () => profile,
    getSuggestedFeeds: async () => ({
      cursor: null,
      items: [{ displayName: "Video", uri: publicFeed }],
    }),
    searchPosts: async (query, sort, options) => {
      expect(options?.hasVideo).toBe(true);
      sorts.push(sort);
      searches.push(query);
      return {
        cursor: null,
        items: [{ ...videoPost(1), text: "Software and web development" }],
      };
    },
  });
  const page = await discovery.read(
    "personalized",
    undefined,
    "en",
    ["software", "web development"],
    "video"
  );
  expect(searches).toContain("software");
  expect(searches).toContain("web development");
  expect(
    page.items.some((item) => item.text === "Software and web development")
  ).toBe(true);
  expect(
    page.items.every((item) =>
      item.media.some((media) => media.type === "video")
    )
  ).toBe(true);
});

test("video source selection favors popular native video generators over weak catalog matches", async () => {
  const reads: string[] = [];
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getFeed: async (uri) => {
      reads.push(uri);
      return { cursor: null, items: [] };
    },
    getProfile: async () => profile,
    getSuggestedFeeds: async () => ({
      cursor: null,
      items: Array.from({ length: 10 }, (_, index) => ({
        contentMode: "app.bsky.feed.defs#contentModeVideo",
        displayName: `Video ${index}`,
        likeCount: index * 100,
        uri: `at://did:plc:example/app.bsky.feed.generator/video${index}`,
      })),
    }),
  });
  await discovery.read("personalized", undefined, "en", [], "video");
  expect(reads).toHaveLength(4);
  expect(reads).toEqual(
    [9, 8, 7, 6].map(
      (index) => `at://did:plc:example/app.bsky.feed.generator/video${index}`
    )
  );
});

test("discovery advances the live catalog after its source buffers drain", async () => {
  const cursors: (string | undefined)[] = [];
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getFeed: async (uri) => ({
      cursor: null,
      items: [post(uri.endsWith("second") ? 2 : 1)],
    }),
    getProfile: async () => profile,
    getSuggestedFeeds: async (options) => {
      cursors.push(options?.cursor);
      return {
        cursor: options?.cursor ? null : "next-catalog",
        items: [
          {
            displayName: "Dynamic",
            uri: options?.cursor
              ? publicFeed.replace("whats-hot", "second")
              : publicFeed,
          },
        ],
      };
    },
  });
  const first = await discovery.read("latest");
  const second = await discovery.read("latest", first.cursor ?? undefined);
  expect(cursors).toEqual([undefined, "next-catalog"]);
  expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
});

test("unavailable generators yield to the remaining live catalog instead of pinning video continuation", async () => {
  const feeds = Array.from(
    { length: 5 },
    (_, index) => `${publicFeed}-${index}`
  );
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getFeed: async (uri) => {
      if (uri !== feeds[4]) {
        throw new ProtocolError("unavailable", "Generator failed");
      }
      return { cursor: null, items: [videoPost(2)] };
    },
    getProfile: async () => profile,
    getSuggestedFeeds: async () => ({
      cursor: null,
      items: feeds.map((uri, index) => ({
        displayName: "Video",
        likeCount: 100 - index,
        uri,
      })),
    }),
  });
  const first = await discovery.read(
    "latest",
    undefined,
    undefined,
    [],
    "video"
  );
  expect(first.items).toEqual([]);
  expect(first.partial).toBe(true);
  expect(first.cursor).toBeString();
  const next = await discovery.read(
    "latest",
    first.cursor ?? undefined,
    undefined,
    [],
    "video"
  );
  expect(next.items.map((item) => item.id)).toEqual([videoPost(2).id]);
});

test("temporary author policy failures retain unserved candidates for continuation", async () => {
  let allowed = false;
  const discovery = new BlueskyDiscovery(
    {
      allowsRecommendations: async () => {
        if (!allowed) {
          throw new ProtocolError("capacity", "Busy", 1);
        }
        return true;
      },
      getAuthorFeed: async () => ({ cursor: null, items: [] }),
      getFeed: async () => ({ cursor: null, items: [videoPost(3)] }),
      getProfile: async () => profile,
    },
    [publicFeed]
  );
  const first = await discovery.read(
    "latest",
    undefined,
    undefined,
    [],
    "video"
  );
  expect(first.items).toEqual([]);
  expect(first.partial).toBe(true);
  expect(first.cursor).toBeString();
  allowed = true;
  const next = await discovery.read(
    "latest",
    first.cursor ?? undefined,
    undefined,
    [],
    "video"
  );
  expect(next.items.map((item) => item.id)).toEqual([videoPost(3).id]);
});

test("author policy work is bounded by the selected page rather than the complete candidate buffers", async () => {
  let checks = 0;
  const feeds = Array.from(
    { length: 4 },
    (_, index) => `at://did:plc:source/app.bsky.feed.generator/pool${index}`
  );
  const discovery = new BlueskyDiscovery(
    {
      allowsRecommendations: async () => {
        checks += 1;
        return true;
      },
      getAuthorFeed: async () => ({ cursor: null, items: [] }),
      getFeed: async (feed) => ({
        cursor: null,
        items: Array.from({ length: 50 }, (_, index) =>
          post(
            index + feeds.indexOf(feed) * 50,
            `did:web:author${index + feeds.indexOf(feed) * 50}.test`
          )
        ),
      }),
      getProfile: async () => profile,
    },
    feeds
  );
  const page = await discovery.read("personalized");
  expect(page.items).toHaveLength(20);
  expect(checks).toBe(20);
  expect(page.cursor).not.toBeNull();
});

test("distinct cold discovery scopes queue behind the active load bound", async () => {
  let active = 0;
  let peak = 0;
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getFeed: async () => ({ cursor: null, items: [] }),
    getProfile: async () => profile,
    getSuggestedFeeds: async () => ({ cursor: null, items: [] }),
    searchPosts: async (query) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });
      active -= 1;
      return { cursor: null, items: [{ ...post(1), text: query }] };
    },
  });
  const pages = await Promise.all(
    Array.from({ length: 16 }, (_, index) =>
      discovery.read("personalized", undefined, "en", [`topic ${index}`])
    )
  );
  expect(pages).toHaveLength(16);
  expect(pages.every((page) => page.items.length === 1)).toBe(true);
  expect(peak).toBeLessThanOrEqual(8);
});

test("popular general video catalogs cannot displace the selected profile's topical generators", async () => {
  const reads: string[] = [];
  const topical = "at://did:plc:source/app.bsky.feed.generator/anime";
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getFeed: async (uri) => {
      reads.push(uri);
      return {
        cursor: null,
        items:
          uri === topical ? [{ ...videoPost(1), text: "Anime animation" }] : [],
      };
    },
    getProfile: async () => profile,
    getSuggestedFeeds: async (options) => ({
      cursor: null,
      items:
        options?.query === "anime"
          ? [{ displayName: "Anime", uri: topical }]
          : Array.from({ length: 10 }, (_, index) => ({
              contentMode: "app.bsky.feed.defs#contentModeVideo",
              displayName: `Popular ${index}`,
              likeCount: 10_000,
              uri: `at://did:plc:source/app.bsky.feed.generator/global${index}`,
            })),
    }),
  });
  const page = await discovery.read(
    "personalized",
    undefined,
    "en",
    ["anime"],
    "video"
  );
  expect(reads[0]).toBe(topical);
  expect(reads).toHaveLength(4);
  expect(page.items.map((item) => item.id)).toEqual([videoPost(1).id]);
});

test("topic-heavy video discovery reserves a declared video generator alongside topical sources", async () => {
  const reads: string[] = [];
  const video = "at://did:plc:source/app.bsky.feed.generator/declared-video";
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getFeed: async (uri) => {
      reads.push(uri);
      return {
        cursor: null,
        items:
          uri === video ? [{ ...videoPost(1), text: "Anime animation" }] : [],
      };
    },
    getProfile: async () => profile,
    getSuggestedFeeds: async (options) => ({
      cursor: null,
      items:
        options?.query === "video"
          ? [
              {
                contentMode: "app.bsky.feed.defs#contentModeVideo",
                displayName: "Videos",
                uri: video,
              },
            ]
          : Array.from({ length: 2 }, (_, index) => ({
              displayName: `Topic ${index}`,
              uri: `at://did:plc:source/app.bsky.feed.generator/${options?.query}${index}`,
            })),
    }),
  });
  const page = await discovery.read(
    "personalized",
    undefined,
    "en",
    ["anime", "manga"],
    "video"
  );
  expect(reads).toHaveLength(4);
  expect(reads[3]).toBe(video);
  expect(page.items.map((item) => item.id)).toEqual([videoPost(1).id]);
});

test("sparse video generators yield to queued sources without losing their cursors", async () => {
  const feeds = Array.from(
    { length: 9 },
    (_, index) => `${publicFeed}-${index}`
  );
  const reads: { uri: string; cursor?: string }[] = [];
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getFeed: async (uri, options) => {
      reads.push({ cursor: options?.cursor, uri });
      if (uri === feeds[8]) {
        return { cursor: null, items: [videoPost(20)] };
      }
      const position = Number(options?.cursor ?? 0);
      return position < 3
        ? { cursor: String(position + 1), items: [post(position)] }
        : { cursor: null, items: [videoPost(Number(uri.slice(-1)) + 1)] };
    },
    getProfile: async () => profile,
    getSuggestedFeeds: async () => ({
      cursor: null,
      items: feeds.map((uri, index) => ({
        displayName: "Video",
        likeCount: 100 - index,
        uri,
      })),
    }),
  });
  const first = await discovery.read("latest", undefined, "en", [], "video");
  expect(first.items).toEqual([]);
  expect(first.partial).toBe(false);
  const next = await discovery.read(
    "latest",
    first.cursor ?? undefined,
    "en",
    [],
    "video"
  );
  expect(next.items).toEqual([]);
  const lastCatalogSource = await discovery.read(
    "latest",
    next.cursor ?? undefined,
    "en",
    [],
    "video"
  );
  expect(lastCatalogSource.items.map((item) => item.id)).toEqual([
    videoPost(20).id,
  ]);
  expect(
    reads.filter(({ uri }) => uri === feeds[0]).map(({ cursor }) => cursor)
  ).toEqual([undefined, "1", "2"]);
  const resumed = await discovery.read(
    "latest",
    lastCatalogSource.cursor ?? undefined,
    "en",
    [],
    "video"
  );
  expect(resumed.items.map((item) => item.id).toSorted()).toEqual(
    [1, 2, 3, 4].map((index) => videoPost(index).id).toSorted()
  );
  expect(reads.findLast(({ uri }) => uri === feeds[0])?.cursor).toBe("3");
  expect(resumed.cursor).toBeString();
  const remaining = await discovery.read(
    "latest",
    resumed.cursor ?? undefined,
    "en",
    [],
    "video"
  );
  expect(remaining.items.map((item) => item.id).toSorted()).toEqual(
    [5, 6, 7, 8].map((index) => videoPost(index).id).toSorted()
  );
  expect(remaining.cursor).toBeNull();
});

test("rotating sparse video sources preserves buffered policy retries", async () => {
  const feeds = Array.from(
    { length: 5 },
    (_, index) => `${publicFeed}-${index}`
  );
  let policyReady = false;
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => {
      if (!policyReady) {
        throw new ProtocolError("unavailable", "Policy pending");
      }
      return true;
    },
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getFeed: async (uri) => ({
      cursor: null,
      items: uri === feeds[0] ? [videoPost(7)] : [],
    }),
    getProfile: async () => profile,
    getSuggestedFeeds: async () => ({
      cursor: null,
      items: feeds.map((uri, index) => ({
        displayName: "Video",
        likeCount: 100 - index,
        uri,
      })),
    }),
  });
  const first = await discovery.read("latest", undefined, "en", [], "video");
  expect(first.partial).toBe(true);
  expect(first.items).toEqual([]);
  policyReady = true;
  const next = await discovery.read(
    "latest",
    first.cursor ?? undefined,
    "en",
    [],
    "video"
  );
  expect(next.items.map((item) => item.id)).toEqual([videoPost(7).id]);
});

test("unavailable focused search yields to public generators rather than pinning the head", async () => {
  let searchReads = 0;
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getFeed: async () => ({
      cursor: null,
      items: [{ ...videoPost(4), text: "Anime clip" }],
    }),
    getProfile: async () => profile,
    getSuggestedFeeds: async () => ({
      cursor: null,
      items: [{ displayName: "Anime", uri: publicFeed }],
    }),
    searchPosts: async () => {
      searchReads += 1;
      throw new ProtocolError("unavailable", "Search endpoint cooling down");
    },
  });
  const first = await discovery.read(
    "personalized",
    undefined,
    "en",
    ["anime"],
    "video"
  );
  expect(first.items).toEqual([]);
  expect(first.partial).toBe(true);
  expect(first.cursor).toBeString();
  const next = await discovery.read(
    "personalized",
    first.cursor ?? undefined,
    "en",
    ["anime"],
    "video"
  );
  expect(next.items.map((item) => item.id)).toEqual([videoPost(4).id]);
  expect(next.cursor).toBeNull();
  expect(searchReads).toBe(2);
});

test("a focused search source timeout still permits generator continuation", async () => {
  const discovery = new BlueskyDiscovery(
    {
      allowsRecommendations: async () => true,
      getAuthorFeed: async () => ({ cursor: null, items: [] }),
      getFeed: async () => ({
        cursor: null,
        items: [{ ...videoPost(6), text: "Anime clip" }],
      }),
      getProfile: async () => profile,
      getSuggestedFeeds: async () => ({
        cursor: null,
        items: [{ displayName: "Anime", uri: publicFeed }],
      }),
      searchPosts: () => new Promise(() => {}),
    },
    undefined,
    { sourceTimeoutMs: 10 }
  );
  const first = await discovery.read(
    "personalized",
    undefined,
    "en",
    ["anime"],
    "video"
  );
  expect(first.items).toEqual([]);
  expect(first.partial).toBe(true);
  expect(first.cursor).toBeString();
  const next = await discovery.read(
    "personalized",
    first.cursor ?? undefined,
    "en",
    ["anime"],
    "video"
  );
  expect(next.items.map((item) => item.id)).toEqual([videoPost(6).id]);
  expect(next.cursor).toBeNull();
});

test.each(["all", "video"] as const)(
  "unavailable searches yield through the final catalog batch and terminate (%s)",
  async (content) => {
    const feeds = Array.from(
      { length: 5 },
      (_, index) => `${publicFeed}-${index}`
    );
    const readFeeds: string[] = [];
    let searchReads = 0;
    const discovery = new BlueskyDiscovery({
      allowsRecommendations: async () => true,
      getAuthorFeed: async () => ({ cursor: null, items: [] }),
      getFeed: async (uri) => {
        readFeeds.push(uri);
        return {
          cursor: null,
          items: [{ ...videoPost(feeds.indexOf(uri)), text: "Anime clip" }],
        };
      },
      getProfile: async () => profile,
      getSuggestedFeeds: async () => ({
        cursor: null,
        items: feeds.map((uri, index) => ({
          displayName: "Anime",
          likeCount: 100 - index,
          uri,
        })),
      }),
      searchPosts: async () => {
        searchReads += 1;
        throw new ProtocolError("unavailable", "Search endpoint cooling down");
      },
    });
    const first = await discovery.read(
      "personalized",
      undefined,
      "en",
      ["anime"],
      content
    );
    expect(first.cursor).toBeString();
    const second = await discovery.read(
      "personalized",
      first.cursor ?? undefined,
      "en",
      ["anime"],
      content
    );
    expect(second.items).toHaveLength(4);
    expect(second.cursor).toBeString();
    const last = await discovery.read(
      "personalized",
      second.cursor ?? undefined,
      "en",
      ["anime"],
      content
    );
    expect(last.items).toHaveLength(1);
    expect(last.cursor).toBeNull();
    expect(
      new Set([...second.items, ...last.items].map((item) => item.id)).size
    ).toBe(5);
    expect(readFeeds.toSorted()).toEqual(feeds.toSorted());
    expect(searchReads).toBe(2);
  }
);

test.each(["personalized", "trending"] as const)(
  "denied %s video search cursors use bounded date windows across replicas",
  async (mode) => {
    const windowCount = 8;
    const store = new MemoryDiscoveryStore();
    const windows: { since: string; until: string }[] = [];
    let searchReads = 0;
    let catalogReads = 0;
    let failWindow = true;
    let failedUntil: string | undefined;
    const excludedAuthor = "did:web:excluded.test";
    const client = {
      allowsRecommendations: async (author: string) =>
        author !== excludedAuthor,
      getAuthorFeed: async () => ({ cursor: null, items: [] }),
      getFeed: async () => ({
        cursor: null,
        items: [{ ...videoPost(90), text: "Anime animation" }],
      }),
      getProfile: async () => profile,
      getSuggestedFeeds: async () => {
        catalogReads += 1;
        return {
          cursor: null,
          items: [{ displayName: "Anime", uri: publicFeed }],
        };
      },
      searchPosts: async (
        _query: string,
        _sort: "top" | "latest",
        options?: { cursor?: string; since?: string; until?: string }
      ) => {
        searchReads += 1;
        if (options?.cursor) {
          throw new ProtocolError(
            "restricted",
            "Search pagination unavailable"
          );
        }
        if (options?.since && options.until) {
          if (failWindow) {
            failWindow = false;
            failedUntil = options.until;
            throw new ProtocolError("unavailable", "Temporary window outage");
          }
          windows.push({ since: options.since, until: options.until });
          return {
            cursor: "also-denied",
            items: [
              { ...videoPost(1), text: "Anime animation" },
              { ...videoPost(1 + windows.length), text: "Anime animation" },
              {
                ...videoPost(100 + windows.length),
                text: "Unrelated gardening",
              },
              {
                ...videoPost(200 + windows.length),
                languages: ["ja"],
                text: "Anime animation",
              },
              {
                ...post(300 + windows.length, excludedAuthor),
                media: videoPost(300 + windows.length).media,
                text: "Anime animation",
              },
            ],
          };
        }
        return {
          cursor: "denied-page",
          items: [{ ...videoPost(1), text: "Anime animation" }],
        };
      },
    };
    let page = await new BlueskyDiscovery(client, undefined, { store }).read(
      mode,
      undefined,
      "en",
      ["anime"],
      "video"
    );
    const ids = page.items.map((item) => item.id);
    const failed = await new BlueskyDiscovery(client, undefined, {
      store,
    }).read(mode, page.cursor ?? undefined, "en", ["anime"], "video");
    expect(failed.items).toHaveLength(0);
    const unavailable = await new BlueskyDiscovery(client, undefined, {
      store,
    }).read(mode, failed.cursor ?? undefined, "en", ["anime"], "video");
    expect(unavailable.items).toHaveLength(0);
    expect(unavailable.cursor).toBeString();
    page = unavailable;
    for (let index = 0; index < windowCount + 3 && page.cursor; index += 1) {
      page = await new BlueskyDiscovery(client, undefined, { store }).read(
        mode,
        page.cursor,
        "en",
        ["anime"],
        "video"
      );
      ids.push(...page.items.map((item) => item.id));
    }
    expect(windows).toHaveLength(windowCount);
    expect(searchReads).toBe(windowCount + 3);
    expect(windows[0]?.until).toBe(failedUntil);
    expect(catalogReads).toBeGreaterThan(0);
    expect(page.cursor).toBeNull();
    expect(ids).toHaveLength(windowCount + 2);
    const span =
      Date.parse(windows[0]?.until ?? "") -
      Date.parse(windows.at(-1)?.since ?? "");
    expect(span).toBeGreaterThanOrEqual(92 * 86_400_000 - 60_000);
    expect(span).toBeLessThanOrEqual(92 * 86_400_000);
    expect(new Set(ids).size).toBe(ids.length);
    for (let index = 0; index < windows.length; index += 1) {
      const window = windows[index];
      const duration =
        Date.parse(window?.until ?? "") - Date.parse(window?.since ?? "");
      expect(duration).toBeGreaterThan(0);
      expect(duration).toBeLessThanOrEqual(33 * 86_400_000);
      if (index > 0) {
        expect(window?.until).toBe(windows[index - 1]?.since);
      }
    }
  }
);

test.each(["unavailable", "timeout"])(
  "failed search windows yield to every catalog batch and retain their position (%s)",
  async (failure) => {
    const store = new MemoryDiscoveryStore();
    const cursor = crypto.randomUUID();
    const until = new Date(
      Math.floor(Date.now() / 60_000) * 60_000
    ).toISOString();
    const since = new Date(Date.parse(until) - 86_400_000).toISOString();
    await store.set(
      `${defaultDiscoveryScope("dynamic-v17")}:snapshot:${cursor}`,
      JSON.stringify({
        catalogExhausted: false,
        catalogFeeds: [],
        content: "video",
        locale: "en",
        mode: "personalized",
        page: 2,
        seen: [],
        sources: [
          {
            actor: "search:anime",
            exhausted: false,
            items: [],
            searchWindow: { since, until },
          },
        ],
        topics: ["anime"],
        windowedSearches: ["search:anime"],
      }),
      900_000
    );
    let recover = false;
    const windows: (string | undefined)[] = [];
    const feeds = Array.from({ length: 5 }, (_, i) => `${publicFeed}${i}`);
    const visited: string[] = [];
    const client = {
      allowsRecommendations: async () => true,
      getAuthorFeed: async () => ({ cursor: null, items: [] }),
      getFeed: async (uri: string) => {
        visited.push(uri);
        return {
          cursor: null,
          items: [
            { ...videoPost(10 + feeds.indexOf(uri)), text: "Anime animation" },
          ],
        };
      },
      getProfile: async () => profile,
      getSuggestedFeeds: async () => ({
        cursor: null,
        items: feeds.map((uri) => ({ displayName: "Anime", uri })),
      }),
      searchPosts: async (
        _q: string,
        _s: "latest" | "top",
        options?: { since?: string }
      ) => {
        windows.push(options?.since);
        if (!recover) {
          if (failure === "timeout") {
            throw new DOMException("Window timeout", "TimeoutError");
          }
          throw new ProtocolError("unavailable", "Window outage");
        }
        return {
          cursor: null,
          items: [{ ...videoPost(99), text: "Anime animation" }],
        };
      },
    };
    let next: string | undefined = cursor;
    const ids: string[] = [];
    for (let index = 0; index < 4; index += 1) {
      const page = await new BlueskyDiscovery(client, undefined, {
        store,
      }).read("personalized", next, "en", ["anime"], "video");
      ids.push(...page.items.map((p) => p.id));
      expect(page.cursor).toBeString();
      next = page.cursor ?? undefined;
    }
    expect(visited.toSorted()).toEqual(feeds.toSorted());
    expect(ids).toHaveLength(5);
    expect(windows).toEqual([since, since]);
    recover = true;
    const recovered = await new BlueskyDiscovery(client, undefined, {
      store,
    }).read("personalized", next, "en", ["anime"], "video");
    expect(recovered.items.map((p) => p.id)).toEqual([videoPost(99).id]);
    expect(windows[2]).toBe(since);
  }
);

test.each([null, "next-empty-catalog"])(
  "empty catalogs restore a failed search window before recovery (%s)",
  async (catalogCursor) => {
    const store = new MemoryDiscoveryStore();
    const cursor = crypto.randomUUID();
    const until = new Date(
      Math.floor(Date.now() / 60_000) * 60_000
    ).toISOString();
    const since = new Date(Date.parse(until) - 86_400_000).toISOString();
    await store.set(
      `${defaultDiscoveryScope("dynamic-v17")}:snapshot:${cursor}`,
      JSON.stringify({
        catalogExhausted: false,
        catalogFeeds: [],
        content: "video",
        locale: "en",
        mode: "personalized",
        page: 2,
        seen: [],
        sources: [
          {
            actor: "search:anime",
            exhausted: false,
            items: [],
            searchWindow: { since, until },
          },
        ],
        topics: ["anime"],
        windowedSearches: ["search:anime"],
      }),
      900_000
    );
    let recover = false;
    let catalogs = 0;
    const windows: (string | undefined)[] = [];
    const client = {
      allowsRecommendations: async () => true,
      getAuthorFeed: async () => ({ cursor: null, items: [] }),
      getProfile: async () => profile,
      getSuggestedFeeds: async () => {
        catalogs += 1;
        return { cursor: catalogCursor, items: [] };
      },
      searchPosts: async (
        _q: string,
        _s: "latest" | "top",
        options?: { since?: string }
      ) => {
        windows.push(options?.since);
        if (!recover) {
          throw new ProtocolError("unavailable", "Temporary window outage");
        }
        return {
          cursor: null,
          items: [{ ...videoPost(99), text: "Anime animation" }],
        };
      },
    };
    let next: string | undefined = cursor;
    for (let index = 0; index < 2; index += 1) {
      const page = await new BlueskyDiscovery(client, undefined, {
        store,
      }).read("personalized", next, "en", ["anime"], "video");
      expect(page.items).toHaveLength(0);
      expect(page.cursor).toBeString();
      next = page.cursor ?? undefined;
    }
    expect(catalogs).toBeGreaterThan(0);
    recover = true;
    const page = await new BlueskyDiscovery(client, undefined, { store }).read(
      "personalized",
      next,
      "en",
      ["anime"],
      "video"
    );
    expect(page.items.map((p) => p.id)).toEqual([videoPost(99).id]);
    expect(windows.slice(0, 3)).toEqual([since, since, since]);
  }
);

test.each(["dynamic-v15", "dynamic-v16"])(
  "%s cursors migrate into an isolated snapshot scope across replicas",
  async (version) => {
    const store = new MemoryDiscoveryStore();
    const legacyScope = defaultDiscoveryScope(version);
    const newScope = defaultDiscoveryScope("dynamic-v17");
    const cursor = crypto.randomUUID();
    const legacyKey = `${legacyScope}:snapshot:${cursor}`;
    const legacy = JSON.stringify({
      catalogExhausted: true,
      catalogFeeds: [],
      content: "video",
      locale: "en",
      mode: "latest",
      page: 1,
      seen: [videoPost(1).id],
      sources: [
        {
          actor: publicFeed,
          cursor: "existing-page",
          exhausted: false,
          items: [],
        },
      ],
      topics: [],
    });
    await store.set(legacyKey, legacy, 900_000);
    const reads: (string | undefined)[] = [];
    const client = {
      allowsRecommendations: async () => true,
      getAuthorFeed: async () => ({ cursor: null, items: [] }),
      getFeed: async (_uri: string, options?: { cursor?: string }) => {
        reads.push(options?.cursor);
        return options?.cursor === "existing-page"
          ? { cursor: "last-page", items: [videoPost(2)] }
          : { cursor: null, items: [videoPost(3)] };
      },
      getProfile: async () => profile,
    };
    const migrated = await new BlueskyDiscovery(client, undefined, {
      store,
    }).read("latest", cursor, "en", [], "video");
    expect(migrated.items.map((item) => item.id)).toEqual([videoPost(2).id]);
    expect(migrated.cursor).toBeString();
    expect(
      await store.get(`${newScope}:snapshot:${migrated.cursor}`)
    ).toBeString();
    expect(
      await store.get(`${legacyScope}:snapshot:${migrated.cursor}`)
    ).toBeNull();
    expect(await store.get(legacyKey)).toBe(legacy);
    const resumed = await new BlueskyDiscovery(client, undefined, {
      store,
    }).read("latest", migrated.cursor ?? undefined, "en", [], "video");
    expect(resumed.items.map((item) => item.id)).toEqual([videoPost(3).id]);
    expect(resumed.cursor).toBeNull();
    expect(reads).toEqual(["existing-page", "last-page"]);
  }
);

test.each(["latest", "personalized", "trending"] as const)(
  "%s can reach an eligible day-89 post without replaying a recent hit or reading beyond the shared source window",
  async (mode) => {
    const day = 86_400_000;
    const current = { ...post(500), text: "Anime release" };
    const old = {
      ...post(501),
      text: "Anime retrospective",
      createdAt: new Date(Date.now() - 89 * day).toISOString(),
    };
    const expired = {
      ...post(502),
      text: "Anime archive",
      createdAt: new Date(Date.now() - 93 * day).toISOString(),
    };
    const windows: { since: number; until: number }[] = [];
    const store = new MemoryDiscoveryStore();
    const discovery = () =>
      new BlueskyDiscovery(
        {
          allowsRecommendations: async () => true,
          getAuthorFeed: async () => ({ cursor: null, items: [] }),
          getProfile: async () => profile,
          searchPosts: async (_query, _sort, options) => {
            const since = Date.parse(options?.since ?? "");
            const until = options?.until
              ? Date.parse(options.until)
              : Date.now() + 1;
            windows.push({ since, until });
            const items = [current, expired];
            if (
              since <= Date.parse(old.createdAt) &&
              Date.parse(old.createdAt) < until
            ) {
              items.push(old);
            }
            return { cursor: null, items };
          },
        },
        undefined,
        { store }
      );
    let page = await discovery().read(mode, undefined, "en", ["anime"]);
    expect(page.items[0]?.id).toBe(current.id);
    expect(windows).toHaveLength(1);
    const ids = page.items.map((item) => item.id);
    for (let i = 0; page.cursor && i < 8; i += 1) {
      page = await discovery().read(mode, page.cursor, "en", ["anime"]);
      ids.push(...page.items.map((item) => item.id));
    }
    expect(page.cursor).toBeNull();
    expect(ids).toEqual([current.id, old.id]);
    expect(windows.length).toBeLessThanOrEqual(7);
    for (let i = 1; i < windows.length; i += 1) {
      expect(windows[i]?.until).toBe(windows[i - 1]?.since);
    }
    expect(Date.now() - (windows.at(-1)?.since ?? Number.NaN)).toBeLessThan(
      92 * day + 301_000
    );
  }
);

test("sparse Trending scans at most three pages, deduplicates and keeps top order", async () => {
  const calls: (string | undefined)[] = [];
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getProfile: async () => profile,
    searchPosts: async (_query, sort, options) => {
      expect(sort).toBe("top");
      calls.push(options?.cursor);
      const index = calls.length;
      return {
        cursor: String(index),
        items: [
          { ...post(0), text: "Anime review" },
          {
            ...post(index, `did:web:author${index}.test`),
            text: "Anime news",
            upstreamCounts: { ...post(0).upstreamCounts, likes: index * 100 },
          },
          { ...post(99), text: "Anime prints. DM to order" },
          {
            ...post(100),
            text: "Anime",
            upstreamCounts: { ...post(0).upstreamCounts, likes: 1 },
          },
          { ...post(101), text: "Gardening" },
          {
            ...post(102),
            text: "See @anime.example and https://example.org/anime",
          },
        ],
      };
    },
  });
  const page = await discovery.read("trending", undefined, "en", ["anime"]);
  expect(calls).toEqual([undefined, "1", "2"]);
  expect(page.items.map((item) => item.upstreamCounts.likes)).toEqual([
    300, 200, 100, 10,
  ]);
  expect(page.cursor).toBeString();
});

test("failed Trending top-ups retain earlier evidence and retry the failed cursor", async () => {
  const calls: (string | undefined)[] = [];
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getProfile: async () => profile,
    searchPosts: async (_query, _sort, options) => {
      calls.push(options?.cursor);
      if (calls.length === 2) {
        throw new ProtocolError("unavailable", "Temporarily unavailable");
      }
      return {
        cursor: options?.cursor ? null : "more",
        items: [{ ...post(calls.length), text: "Anime news" }],
      };
    },
  });
  const page = await discovery.read("trending", undefined, "en", ["anime"]);
  expect(page.items.map((item) => item.id)).toEqual([post(1).id]);
  expect(page.partial).toBe(true);
  const next = await discovery.read(
    "trending",
    page.cursor ?? undefined,
    "en",
    ["anime"]
  );
  expect(next.items.map((item) => item.id)).toEqual([post(3).id]);
  expect(calls).toEqual([undefined, "more", "more"]);
});

test("Latest returns the selected posts chronologically after author balancing", async () => {
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getProfile: async () => profile,
    searchPosts: async () => ({
      cursor: null,
      items: [post(1), post(2), post(3, "did:web:other.test")],
    }),
  });
  const page = await discovery.read("latest", undefined, "en", ["example"]);
  expect(page.items.map((item) => item.createdAt)).toEqual(
    [1, 2, 3].map((index) => post(index).createdAt)
  );
});

test("continuation revalidation removes edits that lose the requested topic", async () => {
  const items = Array.from({ length: 21 }, (_, index) => post(index));
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getProfile: async () => profile,
    getPosts: async (ids) =>
      items
        .filter((item) => ids.includes(item.id))
        .map((item) => ({ ...item, text: "Edited unrelated text" })),
    searchPosts: async () => ({ cursor: null, items }),
  });
  const first = await discovery.read("latest", undefined, "en", ["example"]);
  const next = await discovery.read("latest", first.cursor ?? undefined, "en", [
    "example",
  ]);
  expect(next.items).toEqual([]);
});

test("a single Latest search can fill a page and retain its buffer without a second request", async () => {
  const limits: number[] = [];
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getProfile: async () => profile,
    searchPosts: async (_query, sort, options) => {
      expect(sort).toBe("latest");
      const limit = options?.limit ?? 0;
      limits.push(limit);
      return {
        cursor: null,
        items: Array.from({ length: limit }, (_, index) => post(index)),
      };
    },
  });
  const head = await discovery.read("latest", undefined, "en", ["example"]);
  expect(head.items).toHaveLength(20);
  const tail = await discovery.read("latest", head.cursor ?? undefined, "en", [
    "example",
  ]);
  expect(tail.items).toHaveLength(10);
  expect(limits).toEqual([30]);
});

test("Trending samples one topical generator beyond top search without replacing buffered primary posts", async () => {
  const entries = Array.from({ length: 21 }, (_, i) => ({
    ...post(i, `did:web:search${i}.test`),
    text: "Astronomy discovery",
  }));
  const breakout = {
    ...post(45, "did:web:breakout.test"),
    text: "Astronomy evidence",
    upstreamCounts: { likes: 400, replies: 0, quotes: 0, reposts: 0 },
  };
  let samples = 0;
  const discovery = new BlueskyDiscovery({
    allowsRecommendations: async () => true,
    getAuthorFeed: async () => ({ cursor: null, items: [] }),
    getProfile: async () => profile,
    searchPosts: async () => ({ cursor: "more", items: entries }),
    getSuggestedFeeds: async (options) => {
      expect(options?.query).toBe("astronomy");
      return {
        cursor: null,
        items: [{ displayName: "Astronomy", uri: publicFeed }],
      };
    },
    getFeed: async () => {
      samples += 1;
      return {
        cursor: "more",
        items: [breakout, post(60), ...entries.slice(0, 1)],
      };
    },
  });
  const first = await discovery.read("trending", undefined, "en", [
    "astronomy",
  ]);
  expect(first.items).toHaveLength(20);
  expect(samples).toBe(0);
  const second = await discovery.read(
    "trending",
    first.cursor ?? undefined,
    "en",
    ["astronomy"]
  );
  expect(samples).toBe(1);
  expect(second.items.map((row) => row.id)).toEqual([
    breakout.id,
    ...entries.slice(20).map((entry) => entry.id),
  ]);
});
