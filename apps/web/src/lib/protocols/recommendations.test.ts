import { expect, test } from "bun:test";

import type { UserProfile } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import {
  defaultNetworkPreferences,
  discoveryTopicsSchema,
} from "@asm/protocols/discovery";

import {
  initialDiscoveryPosition,
  readProgressiveDiscovery,
} from "./progressive-discovery";
import {
  boundDiscoveryPage,
  relativeMomentum,
  localDiscoveryTopics,
  relatedFeedTopics,
  replaceAssociations,
  explorationBudget,
  discoveryTopics,
  diversifyDiscoverySources,
  isRetrievalTopic,
  isRelatedFeedPost,
  rankExternalForViewer,
  scheduleExternalForViewer,
  relatedDiscoveryTopics,
  viewerDiscoveryTopics,
} from "./recommendations";

const profile: UserProfile = {
  authorWeights: {},
  negativeTagWeights: { politics: 5 },
  tagWeights: { astronomy: 8, gardening: 2, politics: 1 },
};

test("related retrieval prioritizes usable concepts over aliases, acronyms and encyclopedia partitions", () => {
  expect(
    relatedDiscoveryTopics(["anime"], {
      aliases: { anime: ["Japanese animation"] },
      avoided: {},
      interests: { anime: ["anime"] },
      related: {
        anime: [
          "anime by studio",
          "anime debuts in 2026",
          "anime based on marvel comics",
          "japanese animation",
          "ova",
          "anime film",
          "tv anime",
          "Anime film",
        ],
      },
      version: "fixture",
    })
  ).toEqual(["tv anime", "anime film", "anime based on marvel comics"]);
});
const post = (id: string, text: string): ExternalPost => ({
  author: {
    displayName: "Fixture",
    handle: "fixture.test",
    id: "did:plc:fixture",
    labels: [],
    source: "bluesky",
    upstreamCounts: {},
    url: "https://bsky.app/profile/did:plc:fixture",
  },
  createdAt: "2026-10-18T10:00:00Z",
  id,
  indexedAt: "2026-10-18T10:00:01Z",
  labels: [],
  languages: [],
  media: [],
  revision: "revision",
  segments: [{ text }],
  source: "bluesky",
  text,
  upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
  url: "https://bsky.app/profile/did:plc:fixture/post/example",
});

test("a verified caption boosts otherwise equal originals and invalid measurements stay neutral", () => {
  const recent = new Date(Date.now() - 60_000).toISOString();
  const first = {
    ...post("first", "Software help and tips"),
    createdAt: recent,
  };
  const second = {
    ...post("second", "Software debugging and releases"),
    createdAt: recent,
  };
  const rank = (value: number) =>
    rankExternalForViewer([first, second], profile, {
      interests: ["software"],
      captionConfidence: (entry) => (entry.id === second.id ? value : 0),
    }).map(({ id }) => id);
  expect(rank(0)).toEqual(rank(Number.NaN));
  expect(rank(0.8)[0]).toBe(second.id);
});

test("For You prefers an engaged technical post over a quiet keyword match inside the same interest gate", () => {
  const quiet = post(
    "quiet-job",
    "software TypeScript job software job software"
  );
  const technical = {
    ...post("technical", "TypeScript software compiler improvements"),
    upstreamCounts: { likes: 200, quotes: 3, replies: 20, reposts: 40 },
  };
  const ranked = rankExternalForViewer(
    [quiet, technical],
    { authorWeights: {}, tagWeights: { software: 1 } },
    { interests: ["software"], now: Date.parse("2026-10-18T12:00:00Z") }
  );
  expect(ranked[0]?.id).toBe("technical");
  expect(ranked.some((candidate) => candidate.id === "quiet-job")).toBe(true);
});

test("a fresh incidental keyword cannot outrank an engaged tutorial from yesterday that matches the viewer's focus", () => {
  const now = Date.parse("2026-10-19T12:00:00Z");
  const incidental = {
    ...post(
      "incidental",
      "Our software is broken, what is happening to the world"
    ),
    createdAt: new Date(now - 60_000).toISOString(),
  };
  const tutorial = {
    ...post(
      "tutorial",
      "TypeScript and web development: a software compiler tutorial"
    ),
    createdAt: new Date(now - 24 * 3_600_000).toISOString(),
    upstreamCounts: { likes: 120, quotes: 2, replies: 8, reposts: 12 },
  };
  const ranked = rankExternalForViewer(
    [incidental, tutorial],
    {
      authorWeights: {},
      tagWeights: {},
    },
    { interests: ["software", "web development", "typescript"], now }
  );
  expect(ranked[0]?.id).toBe("tutorial");
  expect(ranked.some((candidate) => candidate.id === "incidental")).toBe(true);
});

test("Gust quality favors fresh engagement over repeating more keyword matches", () => {
  const weak = post("weak", "software astronomy gardening");
  const strong = {
    ...post("strong", "software"),
    upstreamCounts: { likes: 800, quotes: 10, replies: 40, reposts: 150 },
  };
  const ranked = rankExternalForViewer([weak, strong], profile, {
    interests: ["software", "astronomy", "gardening"],
    now: Date.parse("2026-10-18T12:00:00Z"),
    video: true,
  });
  expect(ranked[0]?.id).toBe("strong");
});

test("equal-quality candidates diversify authors and exploration preserves interest priority", () => {
  const first = post("one", "astronomy");
  const same = post("two", "astronomy");
  const different = {
    ...post("three", "astronomy"),
    author: { ...first.author, id: "did:plc:other" },
  };
  const broad = post("four", "cooking");
  const ranked = rankExternalForViewer(
    [first, same, different, broad],
    profile,
    { allowExploration: true, interests: ["astronomy"] }
  );
  expect(ranked.slice(0, 2).map((entry) => entry.author.id)).toEqual([
    first.author.id,
    different.author.id,
  ]);
  expect(ranked.some((entry) => entry.id === broad.id)).toBe(true);
});

test("explicit interests control discovery terms even when learned and graph weights prefer politics", () => {
  const drifted: UserProfile = {
    authorWeights: {},
    expandedEntityWeights: { elections: 999 },
    tagWeights: { news: 888, politics: 999, software: 1 },
  };
  const topics = discoveryTopics(drifted, [
    "software",
    "web development",
    "tech",
  ]);
  expect(topics).toContain("software");
  expect(topics).toContain("web development");
  expect(topics).not.toContain("politics");
  expect(topics).not.toContain("elections");
});

test("primary retrieval reserves descendant topics for the related discovery stage", () => {
  const topics = discoveryTopics(
    profile,
    ["software", "web development", "tech"],
    {
      avoided: {},
      interests: {},
      related: {
        software: [
          "AJAX (programming)",
          "ajax programming",
          "!!!",
          "a",
          "x".repeat(81),
          "  Automattic  ",
        ],
      },
      version: "fixture",
    }
  );
  expect(topics).toEqual(["software", "web development", "tech"]);
  expect(discoveryTopicsSchema.safeParse(topics).success).toBe(true);
});

test("retrieval excludes ambiguous short aliases unless the viewer selected the acronym", () => {
  const aliases = {
    aliases: { typescript: ["TS", "TypeScript compiler"] },
    avoided: {},
    interests: {},
    version: "short-alias-regression",
  };
  expect(discoveryTopics(profile, ["typescript"], aliases)).toEqual([
    "typescript",
    "typescript compiler",
  ]);
  expect(discoveryTopics(profile, ["ts"], aliases)).toEqual(["ts"]);
});

test("Unicode discovery terms retain combining marks from supported languages", () => {
  const topics = discoveryTopics(profile, ["प्रोग्रामिंग", "cafe\u0301"], {
    avoided: {},
    interests: {},
    related: { प्रोग्रामिंग: ["वेब (विकास)"] },
    version: "fixture",
  });
  expect(topics).toEqual(["प्रोग्रामिंग", "café"]);
  expect(discoveryTopicsSchema.safeParse(topics).success).toBe(true);
});

test("For You and Trending never admit viral off-topic content to an explicitly focused profile", () => {
  const viral = {
    ...post("viral-politics", "Election news and world politics"),
    upstreamCounts: {
      likes: 10_000_000,
      quotes: 10_000_000,
      replies: 10_000_000,
      reposts: 10_000_000,
    },
  };
  const software = {
    ...post("software", "TypeScript and React hooks tutorial"),
    upstreamCounts: { likes: 20, quotes: 0, replies: 0, reposts: 0 },
  };
  const drifted: UserProfile = {
    authorWeights: { "did:plc:fixture": 999 },
    expandedEntityWeights: { politics: 99_999 },
    tagWeights: { news: 99_999, politics: 99_999, software: 1 },
  };
  for (const mode of ["personalized", "trending"] as const) {
    const ranked = rankExternalForViewer([viral, software], drifted, {
      interests: ["software", "web development"],
      mode,
      topicScope: {
        avoided: {},
        interests: { software: ["typescript", "react hooks"] },
        version: "fixture",
      },
    });
    expect(ranked.map((item) => item.id)).toEqual(["software"]);
    expect(
      rankExternalForViewer([viral], drifted, { interests: ["software"], mode })
    ).toEqual([]);
  }
});

test("discovery terms come from weighted persona signals without negative topics or query operators", () => {
  expect(discoveryTopics(profile)).toEqual(["astronomy", "gardening"]);
  expect(
    discoveryTopics({
      authorWeights: {},
      tagWeights: { "from:someone OR *": 2 },
    })
  ).toEqual(["from someone or"]);
});

test("different personas rank the same live candidates differently and penalize negative interests", () => {
  const posts = [
    post("politics", "politics"),
    post("garden", "gardening"),
    post("space", "astronomy"),
  ];
  expect(rankExternalForViewer(posts, profile).map((item) => item.id)).toEqual([
    "space",
    "garden",
    "politics",
  ]);
  expect(
    rankExternalForViewer(posts, {
      authorWeights: {},
      tagWeights: { gardening: 10 },
    })[0]?.id
  ).toBe("garden");
  expect(posts[0]?.id).toBe("politics");
});

test("Trending prioritizes popular eligible posts over learned affinity and excludes off-topic virality", () => {
  const quiet = {
    ...post("quiet", "software tutorial"),
    upstreamCounts: { likes: 1 },
  };
  const popular = {
    ...post("popular", "software release"),
    upstreamCounts: { likes: 10_000, replies: 400 },
  };
  const offTopic = {
    ...post("off-topic", "Election news"),
    upstreamCounts: { likes: 1_000_000 },
  };
  const ranked = rankExternalForViewer(
    [quiet, offTopic, popular],
    {
      authorWeights: { [quiet.author.id]: 10_000 },
      tagWeights: { tutorial: 10_000 },
    },
    {
      interests: ["software"],
      mode: "trending",
      now: Date.parse("2026-10-18T11:00:00Z"),
    }
  );
  expect(ranked.map((entry) => entry.id)).toEqual(["popular"]);
});

test("structured tags and alt text personalize even when the caption has no topic words", () => {
  const plain = post("plain", "A new post");
  const alt = {
    ...post("alt", "A new post"),
    media: [
      {
        alt: "An astronomy observatory",
        type: "image" as const,
        url: "https://cdn.bsky.app/image.jpg",
      },
    ],
  };
  const tagged = { ...post("tagged", "A new post"), tags: ["Astronomy"] };
  expect(
    rankExternalForViewer([plain, alt, tagged], profile).map((item) => item.id)
  ).toEqual(["tagged", "alt", "plain"]);
  const avoided = {
    ...tagged,
    facets: { links: [], mentions: [], tags: ["Politics"] },
    id: "avoided",
  };
  expect(rankExternalForViewer([avoided, plain], profile)[0]?.id).toBe("plain");
});

test("interest maps add together instead of overwriting native, topic and session preferences", () => {
  const preferences = {
    authorWeights: {},
    sessionTagWeights: { space: 1 },
    tagWeights: { gardening: 5, space: 3 },
    topicAffinities: { space: 2 },
  };
  expect(discoveryTopics(preferences)).toEqual(["space", "gardening"]);
  expect(
    rankExternalForViewer(
      [
        { ...post("garden", ""), tags: ["gardening"] },
        { ...post("space", ""), tags: ["space"] },
      ],
      preferences
    )[0]?.id
  ).toBe("space");
});

test("author avoidance and format taste use the same ASM persona", () => {
  const known = post("known", "Hello");
  const image = {
    ...post("image", "Hello"),
    author: { ...known.author, id: "did:plc:other" },
    media: [
      {
        alt: "Portrait",
        type: "image" as const,
        url: "https://cdn.bsky.app/image.jpg",
      },
    ],
  };
  const preferences = {
    authorWeights: { [known.author.id]: 2 },
    formatAffinities: { audio: 0, image: 1, text: 0, video: 0 },
    tagWeights: {},
  };
  expect(rankExternalForViewer([image, known], preferences)[0]?.id).toBe(
    "known"
  );
  expect(
    rankExternalForViewer([known, image], {
      ...preferences,
      negativeAuthorWeights: { [known.author.id]: 5 },
    })[0]?.id
  ).toBe("image");
});

test("regional metadata, freshness and top-level originals improve weak-interest ties", () => {
  const now = Date.parse("2026-10-18T10:00:00Z");
  const plain = post("plain", "Hello");
  const regional = { ...post("regional", "Hello"), tags: ["India"] };
  const reply = { ...post("reply", "Hello"), replyTo: plain.id };
  const old = { ...post("old", "Hello"), createdAt: "2026-10-01T10:00:00Z" };
  const preferences = { authorWeights: {}, tagWeights: {} };
  expect(
    rankExternalForViewer([old, reply, plain, regional], preferences, {
      locale: "en-IN",
      now,
    }).map((item) => item.id)
  ).toEqual(["regional", "plain", "reply", "old"]);
  expect(
    rankExternalForViewer(
      [plain, { ...plain, id: "english", languages: ["en"] }],
      preferences,
      { locale: "en-IN", now }
    )[0]?.id
  ).toBe("plain");
});

test("a lone low confidence search cannot select the entire external discovery pool", () => {
  expect(
    discoveryTopics({
      authorWeights: {},
      summary: {
        dominantTopic: "f1",
        preferredFormat: "balanced",
        topTags: ["f1"],
      },
      tagWeights: { f1: 0.05 },
      topicAffinities: { f1: 0.05 },
    })
  ).toEqual([]);
  expect(
    discoveryTopics({
      authorWeights: {},
      tagWeights: { art: 0.8, f1: 0.05 },
      topicAffinities: { art: 0.8, f1: 0.05 },
    })
  ).toEqual(["art"]);
});

test("fresh relevant For You posts beat old posts with repeated keyword matches", () => {
  const fresh = {
    ...post("fresh", "astronomy"),
    createdAt: "2026-10-19T09:00:00Z",
  };
  const old = {
    ...post("old", "astronomy gardening"),
    createdAt: "2026-10-12T09:00:00Z",
  };
  expect(
    rankExternalForViewer([old, fresh], profile, {
      interests: ["astronomy", "gardening"],
      now: Date.parse("2026-10-19T10:00:00Z"),
    })[0]?.id
  ).toBe("fresh");
});

test("catalog administrative labels never displace useful interest queries", () => {
  const topics = discoveryTopics(profile, ["engineering"], {
    avoided: {},
    interests: {},
    related: {
      engineering: [
        "engineering by country",
        "portal:engineering",
        "engineering stubs",
        "electrical engineering",
      ],
    },
    version: "test",
  });
  expect(topics).toEqual(["engineering"]);
});

test("retrieval skips taxonomy partitions while retaining real concepts", () => {
  const topics = [
    "anime by medium",
    "anime by studio",
    "anime debuts by date",
    "anime debuts in 2026",
    "years of anime",
    "articles with short description",
    "anime by composer",
    "HTTP redirects",
    "anime series",
    "japanese animation",
    "tv anime",
    "painting by numbers",
  ];
  expect(topics.filter(isRetrievalTopic)).toEqual([
    "HTTP redirects",
    "anime series",
    "japanese animation",
    "tv anime",
    "painting by numbers",
  ]);
});

test("a short descendant is not mistaken for an alias of a long selected interest", () => {
  const root = "science, technology, engineering, and mathematics";
  const topics = discoveryTopics(profile, ["engineering", "technology", root], {
    aliases: { [root]: ["STEM"] },
    avoided: {},
    interests: { [root]: ["math", "science", "stem"] },
    related: { [root]: ["math", "science"] },
    version: "aliases",
  });
  expect(topics).toContain("stem");
  expect(topics).not.toContain("math");
  expect(topics).not.toContain("science");
});

test("profile-only retrieval filters administrative weights before limiting direct topics", () => {
  const learned: UserProfile = {
    authorWeights: {},
    tagWeights: {
      "HTTP redirects": 1,
      animation: 4,
      anime: 5,
      "anime by composer": 9,
      "anime by date": 6,
      "anime by medium": 8,
      "anime by source": 7,
      "anime by studio": 10,
      "anime film": 2,
      manga: 3,
    },
  };
  expect(discoveryTopics(learned)).toEqual([
    "anime",
    "animation",
    "manga",
    "anime film",
    "http redirects",
  ]);
});

test("profile-only retrieval skips excluded related candidates before choosing a later valid topic", () => {
  const learned: UserProfile = {
    authorWeights: {},
    expandedEntityWeights: {
      "anime by medium": 9,
      "anime by studio": 10,
      "tv anime": 8,
    },
    tagWeights: {
      animation: 4,
      anime: 5,
      "anime film": 2,
      "anime series": 1,
      manga: 3,
    },
  };
  expect(discoveryTopics(learned)).toEqual([
    "anime",
    "animation",
    "manga",
    "anime film",
    "tv anime",
  ]);
});

test("personalized discovery rotates comparable posts and keeps a sparse pool available", () => {
  const seen = post("seen", "Gardening in spring");
  const fresh = post("fresh", "Gardening in autumn");
  const options = {
    now: Date.parse(seen.createdAt),
    recentlyServed: new Set([seen.id]),
  };
  expect(rankExternalForViewer([seen, fresh], profile, options)).toEqual([
    fresh,
    seen,
  ]);
  expect(rankExternalForViewer([seen], profile, options)).toEqual([seen]);
});

test.each(["personalized", "trending"] as const)(
  "recent delivery on another tab breaks ties without excluding a sparse %s candidate",
  (mode) => {
    const other = post("other", "Field notes on coastal birds");
    const original = post("original", "Field notes on mountain trails");
    other.upstreamCounts.likes = 20;
    original.upstreamCounts.likes = 20;
    const options = {
      mode,
      now: Date.parse(original.createdAt),
      peerServed: new Set([other.id]),
    };
    expect(rankExternalForViewer([other, original], profile, options)).toEqual([
      original,
      other,
    ]);
    expect(rankExternalForViewer([other], profile, options)).toEqual([other]);
  }
);

test("several offer prices reduce rank while price discussions and lone amounts remain eligible", () => {
  const listing = post("listing", "Custom art packages from €10, €20 and €45");
  const discussion = post(
    "discussion",
    "Would you pay €10, €20 or €45 for a painting?"
  );
  const single = post("single", "I bought a paint set for €10 at a market.");
  const options = { now: Date.parse(listing.createdAt) };
  expect(
    rankExternalForViewer([listing, discussion, single], profile, options)
  ).toEqual([discussion, single, listing]);
});

test("a common parent topic still leaves room for a new subtopic", () => {
  const posts = [
    post("a", "A new telescope"),
    post("b", "Lunar eclipse"),
    post("c", "Soil microbes"),
  ];
  const topics = new Map([
    ["a", ["science", "space"]],
    ["b", ["science", "space"]],
    ["c", ["science", "biology"]],
  ]);
  const ranked = rankExternalForViewer(
    posts,
    { authorWeights: {}, tagWeights: {} },
    { topics }
  );
  expect(ranked.map((item) => item.id)).toEqual(["a", "c", "b"]);
});

test("independent conversations break up replies to the same thread", () => {
  const replies = ["first", "second", "third"].map((id) => ({
    ...post(id, id),
    replyRoot: id === "third" ? "other" : "root",
  }));
  const ranked = rankExternalForViewer(replies, profile);
  expect(ranked.map((item) => item.id)).toEqual(["first", "third", "second"]);
});

test("neighbor selection respects negative feedback, multiple interests and empty taxonomies", () => {
  const topics = viewerDiscoveryTopics(
    ["anime", "cooking"],
    undefined,
    {
      ...profile,
      negativeTagWeights: { cosplay: 1 },
      sessionTagWeights: { gaming: 5 },
    },
    ["twitch"],
    ["cosplay", "gaming", "twitch", "baking"]
  );
  expect(topics[0]).toBe("gaming");
  expect(topics.slice(0, 5)).toContain("baking");
  expect(topics).not.toContain("cosplay");
  expect(topics).not.toContain("twitch");
  expect(topics).not.toContain("anime");
  expect(
    viewerDiscoveryTopics(["violin restoration"], undefined, profile, [])
  ).toEqual([]);
});

test.each([false, true])(
  "sparse exact page retains usable data when top-up failure is %s",
  async (fail) => {
    const exact = post("exact", "Anime");
    const neighbor = post("near", "Gaming");

    const result = await readProgressiveDiscovery(
      {
        cursor: null,
        mode: "personalized",
        signal: new AbortController().signal,
      },
      initialDiscoveryPosition,
      new Set(),
      (options, known) => {
        if (!options.discoveryLevel) {
          return Promise.resolve({
            items: [exact],
            cursor: null,
            partial: false,
          });
        }
        expect(known.has(exact.id)).toBe(true);
        if (fail) {
          return Promise.reject(new Error("offline"));
        }
        return Promise.resolve({
          items: [exact, neighbor],
          cursor: "more",
          partial: false,
        });
      },
      1
    );
    expect(result.items.map((item) => item.id)).toEqual(
      fail ? ["exact"] : ["exact", "near"]
    );
    expect(result.nextPosition?.level).toBe(1);
    expect(result.nextPosition?.cursor).toBe(fail ? null : "more");
  }
);

test("a niche topic can expand from direct graph neighbors without a taxonomy", () => {
  const viewer = {
    ...profile,
    expandedEntityWeights: { luthier: 1, celebrity: 1 },
    sessionTagWeights: { celebrity: 1, sports: 1 },
  };
  expect(
    viewerDiscoveryTopics(
      ["violin restoration"],
      undefined,
      viewer,
      [],
      ["luthier"]
    )
  ).toEqual(["luthier"]);
  expect(viewerDiscoveryTopics([], undefined, viewer, [])).toEqual([]);
});

const makePosts = (group: string, size: number) =>
  Array.from({ length: size }, (_, i) => post(group + i, group + i));

test("a ranked shortlist preserves both its winners and the unserved remainder", () => {
  const primary = makePosts("primary", 40);
  const social = makePosts("social", 32);
  const order = [...primary].toReversed();
  const page = boundDiscoveryPage(
    [...social, ...order],
    primary,
    new Set(),
    false,
    4,
    20
  );
  expect(page.items).toEqual([...social.slice(0, 30), ...order.slice(0, 20)]);
  expect(page.deferred).toEqual(order.slice(20));
  const filtered = boundDiscoveryPage(
    order.slice(0, 24),
    primary,
    new Set(),
    false,
    4,
    20
  );
  expect(filtered.items).toHaveLength(24);
  expect(filtered.deferred).toEqual([]);
});

test.each([26, 28, 30, 50])(
  "preserves the entire consumed page alongside %i social posts",
  (count) => {
    const primary = makePosts("primary", 20);
    const social = makePosts("social", count);
    const related = makePosts("related", 4).map((item) => ({
      ...item,
      author: { ...item.author, id: item.id },
    }));
    const ids = new Set(related.map((item) => item.id));
    const { items: result } = boundDiscoveryPage(
      [...related, ...social, ...primary],
      primary,
      ids
    );
    expect(result).toHaveLength(50);
    expect(result.filter((item) => ids.has(item.id))).toHaveLength(
      Math.max(0, 30 - count)
    );
    expect(result.filter((item) => !ids.has(item.id))).toEqual([
      ...social.slice(0, 30),
      ...primary,
    ]);
  }
);

test("a viral related copy cannot displace cursor-consumed content on a full page", () => {
  const text =
    "A unique detailed account of the telescope project and its latest discoveries in astronomy.";
  const original = post("original", text);
  const copy = { ...post("copy", text), upstreamCounts: { likes: 1_000_000 } };
  const primary = [...makePosts("primary", 19), original];
  const pool = [copy, ...makePosts("social", 31), ...primary];
  const ranked = rankExternalForViewer(pool, profile, {
    primaryIds: new Set(primary.map((item) => item.id)),
  });
  expect(ranked).toContain(original);
  expect(ranked).not.toContain(copy);
  for (const candidates of [pool, ranked]) {
    const { items: page } = boundDiscoveryPage(
      candidates,
      primary,
      new Set([copy.id])
    );
    expect(page).toHaveLength(50);
    expect(page).toContain(original);
    expect(page).not.toContain(copy);
  }
});

test("deferred mixed pages retain the overflow without resurrecting duplicated content", () => {
  const primary = makePosts("primary", 20);
  const original = post(
    "original",
    "A unique detailed account of the telescope project and its latest discoveries in astronomy."
  );
  const copy = { ...post("copy", original.text), source: "mastodon" as const };
  const overflow = {
    ...post("overflow", "overflow"),
    source: "mastodon" as const,
  };
  const { deferred } = boundDiscoveryPage(
    [...primary, original, ...makePosts("social", 29), copy, overflow],
    [...primary, original],
    new Set()
  );
  expect(deferred).toEqual([overflow]);
});

test("large external reranks send numeric groups only and preserve local order on failure", async () => {
  const rows = Array.from({ length: 200 }, (_, i) =>
    post(`private-id-${i}`, `private text ${i}`)
  );
  const options = { now: Date.now() };
  const fallback = await scheduleExternalForViewer(
    rows,
    profile,
    options,
    (payload, size) => {
      expect(payload).not.toContain("private");
      expect(size).toBe(200);
      expect(JSON.parse(payload).external.scores).toHaveLength(size);
      return Promise.resolve(null);
    }
  );
  expect(fallback).toEqual(rankExternalForViewer(rows, profile, options));
  const small = await scheduleExternalForViewer(
    rows.slice(0, 20),
    profile,
    options,
    () => {
      throw new Error("tiny dispatch");
    }
  );
  expect(small).toHaveLength(20);
});

test("Trending gives recent engagement a chance against a day of accumulated reactions", () => {
  const now = Date.now();
  const hot = {
    ...post("hot", "Software editors add new extensions"),
    createdAt: new Date(now - 1_200_000).toISOString(),
    upstreamCounts: { likes: 40 },
  };
  const old = {
    ...post("old", "Software packaging report"),
    createdAt: new Date(now - 86_400_000).toISOString(),
    upstreamCounts: { likes: 1000 },
  };
  const config = { mode: "trending", interests: ["software"], now } as const;
  expect(
    rankExternalForViewer([old, hot], profile, {
      ...config,
      interests: ["software"],
    }).map((item) => item.id)
  ).toEqual(["hot", "old"]);
});

test("Trending separates recent traction from chronological order, reply volume and stale popularity", () => {
  const now = Date.parse("2026-10-19T12:00:00Z");
  const rows = [
    ["newest", 0, 10, 0],
    ["argument", 1, 0, 40_000],
    ["rising", 20, 40, 0],
    ["archive", 1440, 1000, 0],
  ] as const;
  const items = rows.map(([id, minutes, likes, replies]) => {
    const base = post(id, id);
    return {
      ...base,
      author: { ...base.author, id },
      createdAt: new Date(now - minutes * 60_000).toISOString(),
      upstreamCounts: { likes, replies },
    };
  });
  const ranked = rankExternalForViewer(items, profile, {
    mode: "trending",
    now,
  });
  expect(ranked.map((row) => row.id)).toEqual([
    "rising",
    "archive",
    "newest",
    "argument",
  ]);
});

test("Trending corroborates independent authors and spaces a shared thread without dropping rows", () => {
  const items = ["one", "two", "three", "four"].map((id, index) => {
    const base = post(id, id);
    return {
      ...base,
      author: { ...base.author, id },
      tags: ["umbrella", index < 2 ? id : "shared"],
      replyRoot: index < 2 ? "thread" : id,
      upstreamCounts: { likes: 50 },
    };
  });
  const ranked = rankExternalForViewer(items, profile, {
    mode: "trending",
    now: Date.parse(items[0].createdAt),
  });
  expect(ranked.map((row) => row.id)).toEqual(["three", "one", "four", "two"]);
});

test("Trending may prefer a well-matched post to a marginally more popular generic item", () => {
  const popular = {
    ...post("popular", "Announcements"),
    upstreamCounts: { likes: 90 },
  };
  const relevant = {
    ...post("personal", "Astronomy"),
    upstreamCounts: { likes: 75 },
  };
  const ranked = rankExternalForViewer([popular, relevant], profile, {
    mode: "trending",
    now: Date.parse(relevant.createdAt),
  });
  expect(ranked[0]?.id).toBe("personal");
});

test("Trending sends numeric evidence only, invalid permutations fall back without losing posts", async () => {
  const rows = Array.from({ length: 200 }, (_, index) => ({
    ...post(`private-id-${index}`, `private text ${index}`),
    upstreamCounts: {
      likes: 10 + index,
      replies: index % 4,
      quotes: 2,
      reposts: 3,
    },
  }));
  const options = {
    now: Date.parse(rows[0].createdAt),
    mode: "trending",
  } as const;
  let dispatched = false;
  const actual = await scheduleExternalForViewer(
    rows,
    profile,
    options,
    (payload, size) => {
      dispatched = true;
      expect(payload).not.toContain("private");
      const { external } = JSON.parse(payload);
      expect(external.evidence).toHaveLength(size);
      expect(external.evidence[0]).toEqual([0, 209, 3, 3, 2]);
      expect(external.scores.every((value: number) => value === 0)).toBe(true);
      return Promise.resolve(Array.from({ length: size }, () => 0));
    }
  );
  expect(dispatched).toBe(true);
  expect(actual).toEqual(rankExternalForViewer(rows, profile, options));
});

test("verified growth breaks Trending ties and is bounded in both worker and fallback scoring", async () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({
    ...post(`post-${i}`, `Topic ${i}`),
    upstreamCounts: { likes: 80, replies: 0, quotes: 0, reposts: 0 },
  }));
  const now = Date.parse(rows[0].createdAt);
  const trendGrowth = new Map([
    [rows[42].id, 10],
    [rows[7].id, Number.NaN],
    [rows[4].id, -1],
  ]);
  const options = { mode: "trending", now, trendGrowth } as const;
  let sent = false;
  const local = await scheduleExternalForViewer(
    rows,
    profile,
    options,
    (payload) => {
      sent = true;
      const { external } = JSON.parse(payload);
      expect(external.scores[0]).toBe(1.5);
      expect(
        external.scores.slice(1).every((score: number) => score === 0)
      ).toBe(true);
      return Promise.resolve(null);
    }
  );
  expect(sent).toBe(true);
  expect(local[0].id).toBe(rows[42].id);
  const pair = rows.slice(0, 2);
  expect(
    rankExternalForViewer(pair, profile, {
      mode: "personalized",
      now,
      trendGrowth: new Map([[pair[1].id, 1.5]]),
    })
  ).toEqual(
    rankExternalForViewer(pair, profile, { mode: "personalized", now })
  );
});

test("a second active post beats stale backfill, while a third waits for other authors", () => {
  const now = Date.now();
  const posts = Array.from({ length: 4 }, (_, index) => {
    const base = post(
      String(index),
      ["First results", "New images", "Another mission", "Archive"][index] ??
        "Fixture"
    );
    return {
      ...base,
      author: { ...base.author, id: index === 3 ? "other" : "same" },
      createdAt: new Date(
        now - (index === 3 ? 72 : 1) * 3_600_000
      ).toISOString(),
      upstreamCounts: { likes: 200 - index },
    };
  });
  const result = rankExternalForViewer(posts, profile, {
    mode: "trending",
    now,
  });
  expect(result.map((entry) => entry.id)).toEqual(["0", "1", "3", "2"]);
});

test("ranked discovery bounds source runs without disturbing chronology within each source", () => {
  const now = Date.now();
  const fresh = { createdAt: new Date(now).toISOString() };
  const first = makePosts("primary", 20).map((item) => ({ ...item, ...fresh }));
  const second = makePosts("supplement", 6).map((item) => ({
    ...item,
    ...fresh,
    source: "mastodon" as const,
  }));
  const ranked = diversifyDiscoverySources(
    [...first, ...second],
    new Set(),
    now
  );
  expect(ranked.filter((item) => item.source === "bluesky")).toEqual(first);
  expect(ranked.filter((item) => item.source === "mastodon")).toEqual(second);
  expect(
    ranked.slice(0, 20).filter((item) => item.source === "mastodon")
  ).toHaveLength(5);
  expect(
    diversifyDiscoverySources(
      [...first, ...second],
      new Set(second.map((item) => item.id)),
      now
    )
  ).toEqual([...first, ...second]);
  expect(
    diversifyDiscoverySources(
      [...first, ...second],
      new Set(),
      now + 49 * 3_600_000
    )
  ).toEqual([...first, ...second]);
});

test("an engaged word salad cannot crowd out a specific post in ranked feeds", () => {
  const meaningful = {
    ...post(
      "original",
      "Anime background painting process and detailed perspective study"
    ),
    upstreamCounts: { likes: 20, replies: 0, reposts: 0, quotes: 0 },
  };
  const noisy = {
    ...meaningful,
    id: "unfocused",
    text: "#anime #food #coupon #promo #movies #sport #sale #art #random",
    upstreamCounts: { ...meaningful.upstreamCounts, likes: 60 },
  };
  for (const mode of ["trending", "personalized"] as const) {
    const ranked = rankExternalForViewer([noisy, meaningful], profile, {
      mode,
      interests: ["anime"],
      now: Date.parse("2026-10-18T12:00:00Z"),
    });
    expect(ranked.map((item) => item.id)).toEqual(["original", "unfocused"]);
  }
});

test("unfamiliar subjects adapt to feedback and small communities can outperform the audience baseline", () => {
  const term = crypto.randomUUID();
  expect(explorationBudget(profile, [term])).toBe(4);
  expect(
    explorationBudget({ ...profile, negativeTagWeights: { [term]: 100 } }, [
      term,
    ])
  ).toBeLessThan(4);
  expect(
    explorationBudget({ ...profile, tagWeights: { [term]: 100 } }, [term])
  ).toBeGreaterThan(4);
  const rows = [100, 10_000, 100_000, 0].map((followers, i) => {
    const item = post(String(i), "topic");
    item.author.upstreamCounts.followers = followers;
    item.upstreamCounts.likes = 20;
    return item;
  });
  const scores = relativeMomentum(rows, Date.parse(rows[0].createdAt));
  expect(scores.get("0")).toBeGreaterThan(0);
  expect(scores.has("3")).toBe(false);
  expect(scores.has("2")).toBe(false);
});

test("a low-context reply gets less credit than an original with the same engagement", () => {
  const reply = { ...post("reply", "what is this?"), replyTo: "thread" };
  const original = post(
    "original",
    "A closer look at the implementation, and a complete explanation of the underlying design and tests"
  );
  expect(rankExternalForViewer([reply, original], profile)[0]?.id).toBe(
    original.id
  );
});

test("public neighbors stay inventory-only and profile controls respect avoidances", () => {
  const root = crypto.randomUUID();
  const candidate = crypto.randomUUID();
  const preferences = defaultNetworkPreferences();
  const context = {
    preferences,
    profile,
    selected: { id: "default", name: "Sample", interests: [root] },
    revision: 1,
    topicScope: undefined,
  };
  replaceAssociations("fixture", [
    { term: root, related: [candidate, "politics"] },
  ]);
  try {
    expect(relatedFeedTopics(context)).toEqual([]);
    expect(localDiscoveryTopics(context, [])).toEqual([candidate]);
    const focused = {
      ...context,
      selected: { ...context.selected, exploration: "focused" as const },
    };
    expect(localDiscoveryTopics(focused, [candidate])).toEqual([]);
    expect(relatedFeedTopics(focused)).toEqual([]);
    expect(explorationBudget(profile, [candidate], "focused")).toBe(0);
    expect(explorationBudget(profile, [candidate], "broad")).toBeGreaterThan(
      explorationBudget(profile, [candidate])
    );
  } finally {
    replaceAssociations("fixture", []);
  }
});

test("a passive skip cannot erase a public neighbor or authorize a remote search", () => {
  const root = "publicroot";
  const candidate = "fixtureterm";
  const preferences = defaultNetworkPreferences();
  const viewer = {
    ...profile,
    negativeTagWeights: { [candidate]: 0.02, blocked: 0.01 },
    incidentalSkips: [candidate],
  };
  const context = {
    preferences,
    profile: viewer,
    selected: { id: "default", name: "Sample", interests: [root] },
    revision: 1,
    topicScope: undefined,
  };
  expect(
    viewerDiscoveryTopics([root], undefined, viewer, [], [candidate])
  ).toEqual([]);
  expect(
    localDiscoveryTopics(context, [], [root], [candidate, "blocked"])
  ).toEqual([candidate]);
  expect(
    localDiscoveryTopics(
      {
        ...context,
        preferences: { ...preferences, avoidedTopics: [candidate] },
      },
      [],
      [root],
      [candidate]
    )
  ).toEqual([]);
  expect(
    localDiscoveryTopics(
      {
        ...context,
        profile: { ...viewer, incidentalSkips: [] },
      },
      [],
      [root],
      [candidate]
    )
  ).toEqual([]);
});

test("a public subject needs an authored label while a learned subject can use prose", () => {
  const context = {
    preferences: defaultNetworkPreferences(),
    profile,
    selected: { id: "default", name: "Sample", interests: ["drawing"] },
    revision: 1,
    topicScope: undefined,
  };
  const credit = post(
    "credit",
    "Scholarship exchange. Illustration by the research group."
  );
  const topic = ["illustration"];
  expect(isRelatedFeedPost(credit, context, topic)).toBe(false);
  expect(isRelatedFeedPost({ ...credit, tags: topic }, context, topic)).toBe(
    true
  );
  expect(
    isRelatedFeedPost(post("art", "My new #Illustration"), context, topic)
  ).toBe(true);
  expect(
    isRelatedFeedPost(
      post("related", "Illustration workshop"),
      context,
      topic,
      topic
    )
  ).toBe(true);
  expect(
    isRelatedFeedPost(
      post("direct", "Drawing and #illustration"),
      context,
      topic,
      topic
    )
  ).toBe(false);
});

const work = (id: string, author: string) => {
  const original = post(id, id);
  return { ...original, author: { ...original.author, id: author } };
};
test("related slots bring new creators even for a serial release", () => {
  const root = work("direct", "one");
  const others = [
    work("episode1", "two"),
    work("episode2", "two"),
    work("duplicate", "one"),
    work("new", "three"),
  ];
  const ranked = boundDiscoveryPage(
    [root, ...others],
    [root],
    new Set(others.map((row) => row.id))
  );
  expect(ranked.items.map((row) => row.id)).toEqual([
    "direct",
    "episode1",
    "new",
  ]);
});

test("caption evidence outranks an incidental tag on a competing work", () => {
  const target = "sketching";
  const tags = [target, "cycling", "fitness"];
  const weak = {
    ...post("weak", "Morning bike ride #sketching #cycling #fitness"),
    tags,
  };
  const strong = {
    ...post("strong", "Sketching a bicycle in motion #cycling #fitness"),
    tags,
  };
  const viewer = { tagWeights: {}, authorWeights: {} };
  const options = { interests: [target], now: Date.parse(strong.createdAt) };
  expect(rankExternalForViewer([weak, strong], viewer, options)[0]?.id).toBe(
    "strong"
  );
  expect(
    rankExternalForViewer([weak, strong], viewer, {
      ...options,
      captionConfidence: (p) => (p.id === weak.id ? 0.8 : 0),
    })[0]?.id
  ).toBe("weak");
});

test("a competitive fresh network post can interrupt a run earlier than a stale alternative", () => {
  const now = Date.now();
  const first = makePosts("primary", 6).map((entry) => ({
    ...entry,
    createdAt: new Date(now - 12 * 3_600_000).toISOString(),
  }));
  const position = (hours: number) => {
    const [entry] = makePosts("alternative", 1);
    const alternative = {
      ...entry,
      source: "mastodon" as const,
      createdAt: new Date(now - hours * 3_600_000).toISOString(),
    };
    return diversifyDiscoverySources(
      [...first, alternative],
      new Set(),
      now
    ).indexOf(alternative);
  };
  expect(position(0)).toBeLessThan(position(36));
});
