import { afterEach, expect, test } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";
import { defaultNetworkPreferences } from "@asm/protocols/discovery";

import { replaceAssociations } from "@/lib/protocols/recommendations";
import { interestTrendingTopics } from "@/lib/recommendations/interest-trending";
import {
  mastodonTopics,
  mixNetworkTopics,
} from "@/lib/recommendations/network-trends";

const preferences = defaultNetworkPreferences();
const context = (interests = ["anime"]) => ({
  preferences,
  profile: { authorWeights: {}, tagWeights: {} },
  revision: 1,
  selected: { id: "default", interests, name: "Everyday" },
  topicScope: undefined,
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
    id,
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

test("selected interests only become sidebar topics when popular recent posts provide evidence", () => {
  const first = post("first", "Anime fans discuss Naruto", ["Naruto"]);
  const second = post("second", "Anime news about Naruto", ["Naruto"]);
  const topics = interestTrendingTopics(
    [first, first, second, post("politics", "Election", ["politics"])],
    context()
  );
  expect(topics.map((topic) => topic.topic)).toEqual(["anime", "naruto"]);
  expect(topics[0].description).toBe(
    "2 popular posts in recent recommendations"
  );
  expect(topics[1].matchedInterests).toEqual(["anime"]);
  expect(interestTrendingTopics([], context())).toEqual([]);
});

test("stale, low-engagement, restricted and default-safe adult posts cannot create trends", () => {
  const old = {
    ...post("old"),
    createdAt: new Date(Date.now() - 8 * 86_400_000).toISOString(),
  };
  const quiet = {
    ...post("quiet"),
    upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
  };
  const adult = { ...post("adult"), labels: ["porn"] };
  const hidden = { ...post("hidden"), labels: ["!hide"] };
  expect(
    interestTrendingTopics([old, quiet, adult, hidden], context())
  ).toEqual([]);
  const explicit = {
    ...context(),
    preferences: { ...preferences, showExplicitContent: true },
  };
  expect(
    interestTrendingTopics([adult, hidden], explicit).map(
      (topic) => topic.topic
    )
  ).toEqual([]);
});

test("a later contextual interest match promotes a topic regardless of post order", () => {
  const tagged = post("tagged", "Anime technology news", ["anime", "ai"]);
  const qualified = {
    ...post("qualified", "Artificial intelligence in animation", ["ai"]),
    author: tagged.author,
  };
  const scoped = {
    ...context(["anime", "ai"]),
    topicScope: {
      avoided: {},
      interests: {},
      qualifiers: { ai: ["artificial", "intelligence"] },
      version: "test",
    },
  };
  const topics = interestTrendingTopics([tagged, qualified], scoped);
  const reversed = interestTrendingTopics([qualified, tagged], scoped);
  expect(topics.map((topic) => topic.topic)).toContain("ai");
  const ai = topics.find((topic) => topic.topic === "ai");
  const reversedAi = reversed.find((topic) => topic.topic === "ai");
  expect(ai?.description).toBe("1 popular post in recent recommendations");
  expect(ai?.description).toBe(reversedAi?.description);
  expect(ai?.matchedInterests?.toSorted()).toEqual(
    reversedAi?.matchedInterests?.toSorted()
  );
  expect(topics.map((topic) => topic.topic).toSorted()).toEqual(
    reversed.map((topic) => topic.topic).toSorted()
  );
});

test("a cluster of co-tags cannot take over the sidebar, even with mature posts enabled", () => {
  const settings = {
    ...context(),
    preferences: { ...preferences, showExplicitContent: true },
  };
  const tags = ["anime", "nsfw", "porn", "pussy", "goon", "slut", "nudes"];
  const unsafe = [post("a", "Anime", tags), post("b", "Anime", tags)];
  const clean = ["c", "d"].map((id) =>
    post(id, "Anime festival", ["anime", "festival", "cosplay", "convention"])
  );
  expect(
    interestTrendingTopics([...unsafe, ...clean], settings).map(
      (row) => row.topic
    )
  ).toEqual(["anime", "festival"]);
});

test("learned neighbors need independent recent evidence and never inflate the selected topic", () => {
  const first = post("first", "Animation festival", []);
  const second = post("second", "Animation awards", []);
  const settings = {
    ...context(),
    neighbors: ["animation", "festival", "gaming", "cosplay"],
    preferences: { ...preferences, avoidedTopics: ["gaming"] },
  };
  const topics = interestTrendingTopics(
    [
      post("root"),
      first,
      first,
      second,
      { ...post("same", "Festival", []), author: first.author },
      post("x", "Gaming", []),
      post("y", "Gaming", []),
      post("z", "Unrelated", []),
    ],
    settings
  );
  expect(topics.map((row) => row.topic)).toEqual(["anime", "animation"]);
  expect(topics[0]?.description).toBe(
    "1 popular post in recent recommendations"
  );
  expect(topics[1]?.description).toBe(
    "2 popular posts in recent recommendations"
  );
});

test("an observed co-tag can be corroborated in relevant text but not links or handles", () => {
  const items = [
    post("plain", "Anime festival and cosplay news", []),
    post("tagged", "Anime event", ["festival", "gaming", "streaming"]),
    post("link", "Anime https://example.org/gaming @streaming.test", []),
    post("other", "Gaming news", []),
  ];
  expect(
    interestTrendingTopics(items, context()).map((row) => row.topic)
  ).toEqual(["anime", "festival"]);
});

test("incidental links, handles and promotional posts cannot create or inflate a sidebar topic", () => {
  const items = [
    post("sale", "Anime prints. DM to order", ["anime"]),
    post("handle", "@anime.test reviews", []),
    post("url", "https://example.org/anime", []),
    post("clean", "Anime festival", []),
  ];
  const topics = interestTrendingTopics(items, context());
  expect(topics).toHaveLength(1);
  expect(topics[0]?.description).toBe(
    "1 popular post in recent recommendations"
  );
});

test("taxonomy descendants cannot inflate root counts and explicit aliases still count", () => {
  const scoped = {
    ...context(),
    topicScope: {
      interests: { anime: ["anime", "animation", "cosplay"] },
      aliases: { anime: ["animation"] },
      avoided: {},
      version: "test",
    },
    neighbors: ["cosplay"],
  };
  const topics = interestTrendingTopics(
    [
      post("root", "Anime news", []),
      post("alias", "Animation news", []),
      post("neighbor", "Cosplay news", []),
      post("another", "Cosplay festival", []),
    ],
    scoped
  );
  expect(topics.map((topic) => [topic.topic, topic.description])).toEqual([
    ["anime", "2 popular posts in recent recommendations"],
    ["cosplay", "2 popular posts in recent recommendations"],
  ]);
});

test("Mastodon evidence counts only authors in the selected content languages", () => {
  const rows = ["one", "two"].map((id) => ({
    ...post(id, "Les nouvelles de la saison anime"),
    source: "mastodon" as const,
    languages: ["fr"],
    upstreamCounts: { likes: 2, replies: 0, quotes: 0, reposts: 0 },
  }));
  const english = {
    ...context(),
    preferences: { ...preferences, contentLanguages: ["en"] },
  };
  expect(mastodonTopics(rows, english, ["anime"])).toEqual([]);
  const mixed = [{ ...rows[0], languages: ["en"] }, rows[1]];
  expect(mastodonTopics(mixed, english, ["anime"])).toEqual([]);
  const bilingual = {
    ...context(),
    preferences: { ...preferences, contentLanguages: ["en", "fr"] },
  };
  expect(mastodonTopics(mixed, bilingual, ["anime"])[0]?.description).toBe(
    "Mastodon · 2 authors"
  );
});

test("network topics interleave distinct evidence without giving a repeated author extra votes", () => {
  const first = {
    ...post("one"),
    source: "mastodon" as const,
    url: "https://mastodon.social/@one/1",
    upstreamCounts: { likes: 2, replies: 0, quotes: 0, reposts: 0 },
  };
  const next = {
    ...first,
    id: "two",
    author: { ...first.author, id: "second" },
  };
  expect(
    mastodonTopics([first, { ...first, id: "copy" }], context(), ["anime"])
  ).toEqual([]);
  const topics = mastodonTopics([first, next], context(), ["anime"]);
  expect(topics[0]?.description).toBe("Mastodon · 2 authors");
  expect(mastodonTopics([first, next], context(), ["cats"])).toEqual([]);
  const social = interestTrendingTopics(
    [post("three", "Comics", ["Comics"])],
    context(["comics"])
  );
  const coverage = {
    type: "coverage_topic" as const,
    source: "rss" as const,
    topic: "Film",
    description: "RSS",
    displayName: "Film",
    link: "https://example.org/film",
  };
  const mixed = mixNetworkTopics(social, topics, [
    { ...coverage, topic: "ANIME" },
    coverage,
  ]);
  expect(mixed.map((row) => row.source)).toEqual([
    "bluesky",
    "mastodon",
    "rss",
  ]);
  expect(mixed.at(-1)?.topic).toBe("Film");
});

const associationSource = "mastodon-trending-test";
function seedMangaNeighbor() {
  replaceAssociations(associationSource, [
    { term: "anime", related: ["manga"] },
  ]);
}

afterEach(() => replaceAssociations(associationSource, []));

test("local topic companions need real support, cannot leak unrelated co-tags or override avoidance", () => {
  const rows = ["one", "two"].map((id) => ({
    ...post(id, "Manga reviews", ["manga", "unrelated"]),
    source: "mastodon" as const,
    upstreamCounts: { likes: 1, quotes: 0, replies: 0, reposts: 0 },
  }));
  expect(mastodonTopics(rows, context(), ["anime"])).toEqual([]);
  seedMangaNeighbor();
  expect(
    mastodonTopics(rows, context(), ["anime"]).map((item) => item.topic)
  ).toEqual(["manga"]);
  expect(mastodonTopics(rows, context(), ["cats"])).toEqual([]);
  expect(
    mastodonTopics(
      rows,
      {
        ...context(),
        preferences: { ...preferences, avoidedTopics: ["manga"] },
      },
      ["anime"]
    )
  ).toEqual([]);
});

test("strong root evidence cannot promote unrelated Mastodon tags on weaker posts", () => {
  const lead = { ...post("lead"), source: "mastodon" as const };
  const rows = ["one", "two"].map((id) => ({
    ...post(id, "Anime discussion", ["anime", "Gardening"]),
    source: "mastodon" as const,
    upstreamCounts: { likes: 1, quotes: 0, replies: 0, reposts: 0 },
  }));
  const posts = [lead, ...rows];
  expect(
    mastodonTopics(posts, context(), ["anime"]).map((item) => item.topic)
  ).toEqual(["anime"]);
  expect(
    mastodonTopics(posts, context([]), []).map((item) => item.topic)
  ).toEqual(["anime", "gardening"]);
});

test("Mastodon tag evidence can come from allowed neighbors and profile aliases", () => {
  seedMangaNeighbor();
  const scope = {
    ...context(),
    topicScope: {
      interests: { anime: ["anime", "japanimation"] },
      aliases: { anime: ["japanimation"] },
      avoided: {},
      version: "test",
    },
  };
  const now = Date.now();
  const rows = ["anime", "manga", "japanimation"].map((tag) => ({
    ...post(tag, "Anime discussion", [tag, "gardening"]),
    createdAt: new Date(now).toISOString(),
    source: "mastodon" as const,
  }));
  const topics = mastodonTopics(rows, scope, ["anime"], now).map(
    (item) => item.topic
  );
  expect(topics.toSorted()).toEqual(["anime", "japanimation", "manga"]);
});

test("a broad source cannot consume the only topic reported by a narrow publisher", () => {
  const network = interestTrendingTopics(
    [post("a"), post("b", "Animation", ["animation"])],
    context(["anime", "animation"])
  );
  const article = {
    type: "coverage_topic" as const,
    source: "rss" as const,
    topic: "ANIME",
    displayName: "Anime",
    description: "RSS",
    link: "https://example.org/story",
  };
  const local = {
    ...article,
    source: "mastodon" as const,
    topic: "animation",
    link: "https://mastodon.social/@a/1",
  };
  expect(mixNetworkTopics(network, [article]).map((row) => row.source)).toEqual(
    ["bluesky", "rss"]
  );
  expect(
    mixNetworkTopics(network, [article]).map((row) => row.topic.toLowerCase())
  ).toEqual(["animation", "anime"]);
  expect(
    mixNetworkTopics(network, [local], [article]).map((row) => row.source)
  ).toEqual(["bluesky", "mastodon", "rss"]);
});
