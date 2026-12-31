import { expect, test } from "bun:test";

import { defaultNetworkPreferences } from "@asm/protocols/discovery";
import {
  freshWorldStories,
  worldLeadSlot,
  homeSlots,
  needsHomeStories,
  parseOutletPrefs,
  worldHomeParams,
  uniqueArticles,
  sources,
} from "@asm/ui/lib/world-stories";
import type { WorldStory } from "@asm/ui/lib/world-stories";

import { installSegment } from "@/lib/protocols/semantic-retrieval";

import {
  coverageGroups,
  coverageScores,
  supportedCoverage,
  recentCoverage,
} from "./coverage";
import { publisherEdition } from "./editions";
import {
  editionTrends,
  homeCandidates,
  rankArticles,
  scoreArticles,
} from "./ranking";

const now = Date.UTC(2026, 11, 27, 12);
function article(
  key: string,
  tags: string[],
  source: WorldStory["source"] = "anime"
): WorldStory {
  return {
    source,
    key,
    title: "Anime news",
    url: `https://example.org/${key}`,
    summary: "Anime",
    author: "Lee",
    published: now,
    tags,
  };
}
const context = {
  preferences: { ...defaultNetworkPreferences(), avoidedTopics: ["sports"] },
  profile: { tagWeights: { anime: 0.8 } },
  selected: { id: "default", name: "Everyday", interests: ["anime", "space"] },
  revision: 0,
  topicScope: undefined,
};
test("short ambiguous headlines do not qualify for Home and exclusions take precedence", () => {
  const entries = [
    article("a", ["Anime"]),
    article("b", []),
    article("c", ["Anime", "Sports"]),
    article("d", ["anime"]),
    article("e", ["unrelated"]),
    article("f", ["space"], "nasa"),
    { ...article("old", ["Anime"]), published: now - 93 * 86_400_000 },
    article("g", ["anime", "explicit"]),
  ];
  const result = rankArticles(
    entries,
    context,
    {},
    new Map([["d", -1]]),
    now,
    true
  );
  expect(result.map((item) => item.key)).toEqual(["a", "f"]);
  expect(rankArticles(entries, undefined, {}, new Map(), now, true)).toEqual(
    []
  );
  expect(
    rankArticles(entries, undefined, {}, new Map(), now, false)
  ).toHaveLength(entries.length);
});
test("World rotates comparable stories, boosts selected tags, and retains every distinct story", () => {
  const entries = [
    article("b", []),
    article("a", ["anime"]),
    article("c", [], "bbc"),
    article("d", [], "wired"),
  ];
  const result = rankArticles(entries, context, {}, new Map(), now, false);
  expect(result[0].key).toBe("a");
  expect(new Set(result.slice(0, 3).map((item) => item.source)).size).toBe(3);
  expect(result).toHaveLength(4);
});
test("outlet mirrors, tracking links and shared posts do not consume extra slots or split a thread", () => {
  const original = article("1", []);
  const copy = {
    ...article("2", []),
    url: "http://www.example.org/1/amp/?utm_source=rss#news",
  };
  const title = "This headline is long enough to identify a syndicated story";
  const list = [
    original,
    copy,
    { ...article("3", []), title },
    { ...article("4", []), title },
    article("5", []),
  ];
  expect(uniqueArticles(list)).toHaveLength(3);
  const { slots } = homeSlots(
    Array.from({ length: 12 }, (_, i) => String(i)),
    list,
    (id) => id,
    (id) => (id === "0" ? [copy.url] : []),
    (id) => id !== "3"
  );
  expect([...slots.keys()]).toEqual(["2", "7"]);
  expect([...slots.values()].map((item) => item.key)).toEqual(["3", "5"]);
});

test("publisher tag aliases, hierarchical categories and avoided synonyms work together", () => {
  const data = [
    article("a", ["Business / Artificial Intelligence"], "wired"),
    article("b", ["Tech"], "verge"),
    article("c", ["Tech", "Games"]),
    article("d", ["Chair"]),
  ];
  const custom = {
    ...context,
    preferences: { ...context.preferences, avoidedTopics: ["gaming"] },
    topicScope: {
      version: "fixture",
      aliases: { technology: ["Tech"], AI: ["Artificial Intelligence"] },
      avoided: { gaming: ["gaming", "games"] },
      interests: {},
      related: {},
    },
    selected: { ...context.selected, interests: ["technology", "AI"] },
  };
  const results = rankArticles(data, custom, {}, new Map(), now, true);
  expect(results.map((entry) => entry.matched)).toEqual([
    ["AI"],
    ["technology"],
  ]);
});
test("live changes ignore reordering and tracking variants from previously loaded pages", () => {
  const first = article("a", ["Anime"]);
  const second = article("b", ["Anime"]);
  const duplicate = {
    ...second,
    key: "copy",
    url: `${second.url}?utm_medium=feed`,
  };
  const next = article("c", ["Anime"]);
  expect(freshWorldStories([first, second], [duplicate, first, next])).toEqual([
    next,
  ]);
  expect(freshWorldStories([first, second], [second, first])).toEqual([]);
  expect(
    freshWorldStories([first, second], [{ ...next, published: now - 1 }])
  ).toEqual([]);
});

test("the publisher index samples sparse topics and excludes unrelated, stale and future posts", () => {
  const stories = [
    ...Array.from({ length: 600 }, (_, i) => article(String(i), ["anime"])),
    article("rare", ["space"], "nasa"),
    article("politics", ["politics"]),
    { ...article("future", ["anime"]), published: now + 600_000 },
  ];
  const pool = homeCandidates(stories, context, now);
  expect(pool).toHaveLength(512);
  expect(pool.some((item) => item.key === "rare")).toBe(true);
  expect(pool.some((item) => ["politics", "future"].includes(item.key))).toBe(
    false
  );
  expect(homeCandidates(stories, undefined, now)).toEqual([]);
});

test("precise headlines can qualify articles with no publisher tags without matching substrings or sidebar text", () => {
  const candidates = [
    {
      ...article("yes", [], "bbc"),
      title: "Software engineering teams publish their new standards",
    },
    {
      ...article("substring", [], "bbc"),
      title: "Software engineerings are unusual words",
    },
    {
      ...article("summary", [], "bbc"),
      title: "A different subject entirely",
      summary: "Software engineering",
    },
    {
      ...article("muted", [], "bbc"),
      title: "Software engineering in professional sports",
    },
  ];
  const selected = {
    ...context,
    selected: { ...context.selected, interests: ["software engineering"] },
  };
  const pool = homeCandidates(candidates, selected, now);
  expect(
    rankArticles(pool, selected, {}, new Map(), now, true).map(
      (item) => item.key
    )
  ).toEqual(["yes"]);
});

test("negative topic weights survive cold-start fallback without screening the entire World directory", () => {
  const reader = {
    ...context,
    selected: { ...context.selected, interests: [] },
    profile: { tagWeights: {}, negativeTagWeights: { politics: 1 } },
  };
  const entries = [article("1", ["politics"]), article("2", ["science"])];
  expect(
    rankArticles(entries, reader, {}, new Map(), now, true).map(
      (item) => item.key
    )
  ).toEqual(["2"]);
  expect(rankArticles(entries, reader, {}, new Map(), now, false)).toHaveLength(
    2
  );
});

test("Latest slots follow timestamps without advancing older stories or breaking threads", () => {
  const rows = [0, 1, 2, 3, 4, 5, 6];
  const entries = [1.5, 2.5, 4.5, 9].map((delay) => ({
    ...article(String(delay), ["anime"]),
    published: now - delay * 60_000,
  }));
  const { slots } = homeSlots(
    rows,
    entries,
    String,
    () => [],
    (i) => i !== 1,
    (i) => new Date(now - i * 60_000).toISOString()
  );
  expect([...slots].map(([row, item]) => [row, item.key])).toEqual([
    ["2", "1.5"],
  ]);
});

test("Home Trending needs independent opens or HN engagement, never publisher views alone", () => {
  const items = [
    { ...article("quiet", ["anime"]), viewCount: 50_000 },
    article("opened", ["anime"]),
    { ...article("voted", ["anime"], "hackernews"), hnId: 3, points: 11 },
    { ...article("old", ["anime"]), published: now - 93 * 86_400_000 },
    { ...article("unrelated", ["software"]), hnId: 4, points: 500 },
  ];
  const opens = { quiet: 9, opened: 11, old: 900 };
  const trending = rankArticles(
    items,
    context,
    opens,
    new Map(),
    now,
    true,
    new Set(),
    "Trending"
  );
  expect(trending.map((item) => item.key).toSorted()).toEqual([
    "opened",
    "voted",
  ]);
  expect(
    rankArticles(
      items,
      context,
      opens,
      new Map(),
      now,
      true,
      new Set(),
      "Latest"
    )
      .map((item) => item.key)
      .toSorted()
  ).toEqual(["opened", "quiet", "voted"]);
});

test("a newer Latest article leads an older timeline without appearing again after a row", () => {
  const head = article("lead", ["anime"]);
  const { slots } = homeSlots(
    [1, 2, 3, 4, 5],
    [head],
    String,
    () => [],
    () => true,
    (i) => new Date(now - i * 60_000).toISOString()
  );
  expect([...slots]).toEqual([[worldLeadSlot, head]]);
});

test.each(["Mixed", "Latest", "Trending"] as const)(
  "Home %s can reach the rolling cutoff while rejecting expired, quiet Trending and muted stories",
  (sort) => {
    const boundary =
      sort === "Mixed" ? now - 90 * 86_400_000 : Date.UTC(2026, 8, 27, 12);
    const entries = [
      article("today", ["anime"]),
      { ...article("eligible", ["anime"], "bbc"), published: boundary },
      { ...article("muted", ["anime"]), published: boundary },
      { ...article("quiet", ["anime"]), published: boundary },
      { ...article("expired", ["anime"]), published: boundary - 1 },
    ];
    const pool = homeCandidates(entries, context, now, sort);
    expect(pool.map((item) => item.key)).not.toContain("expired");
    for (const candidates of [pool, entries]) {
      const items = rankArticles(
        candidates,
        context,
        {
          today: 11,
          eligible: 11,
          muted: 50,
          expired: 5000,
        },
        new Map([["muted", -1]]),
        now,
        true,
        new Set(),
        sort
      );
      const keys = items.map((item) => item.key);
      expect(keys[0]).toBe("today");
      expect(keys.toSorted()).toEqual(
        sort === "Trending"
          ? ["eligible", "today"]
          : ["eligible", "quiet", "today"]
      );
    }
  }
);

test("a dense publisher index retains older matches without growing the Home pool", () => {
  const stories = Array.from({ length: 1500 }, (_, i) =>
    article(String(i), ["anime"])
  );
  stories.push({
    ...article("history", ["anime"]),
    published: now - 89 * 86_400_000,
  });
  for (const interests of [[], ["anime"]]) {
    const selected = { ...context.selected, interests };
    const pool = homeCandidates(stories, { ...context, selected }, now);
    expect(pool).toHaveLength(512);
    expect(pool.at(-1)?.key).toBe("history");
  }
});

test("exhausting primary rows leaves only unplaced, unlinked stories in the ranked tail", () => {
  const items = ["one", "two", "three", "four"].map((key) =>
    article(key, ["anime"])
  );
  const rows = [1, 2, 3, 4];
  const { slots, tail } = homeSlots(
    rows,
    items,
    String,
    () => [`${items[1]?.url}?utm_source=shared`],
    () => true
  );
  expect([...slots.values()].map((item) => item.key)).toEqual(["one"]);
  expect(tail.map((item) => item.key)).toEqual(["three", "four"]);
  expect(
    homeSlots(
      [],
      items,
      String,
      () => [],
      () => true
    ).tail
  ).toEqual(items);
});

test("Latest continues chronologically after the final thread without replaying the lead story", () => {
  const items = [0, 2, 5, 9].map((age) => ({
    ...article(String(age), ["anime"]),
    published: now - age * 86_400_000,
  }));
  const { slots, tail } = homeSlots(
    [1, 3],
    items,
    String,
    () => [],
    () => true,
    (age) => new Date(now - age * 86_400_000).toISOString()
  );
  expect(slots.get(worldLeadSlot)?.key).toBe("0");
  expect(tail.map((item) => item.key)).toEqual(["5", "9"]);
});

test("historical sampling keeps the fresh Trending budget intact", () => {
  const fresh = Array.from({ length: 512 }, (_, i) =>
    article(String(i), ["anime"])
  );
  const historical = Array.from({ length: 80 }, (_, i) => ({
    ...article(`past${i}`, ["anime"]),
    published: now - (i + 1) * 86_400_000,
  }));
  const pool = homeCandidates(
    [...fresh, ...historical],
    context,
    now,
    "Trending"
  );
  expect(pool.filter((item) => item.published === now)).toHaveLength(512);
  expect(pool).toHaveLength(592);
});

test("Latest orders an article against the newest reply of the next complete mobile thread", () => {
  const hour = 3_600_000;
  const story = { ...article("ten", ["anime"]), published: now - 2 * hour };
  const place = (rows: number[]) =>
    homeSlots(
      rows,
      [story],
      String,
      () => [],
      (age) => age !== 3,
      (age) => new Date(now - age * hour).toISOString()
    );
  const between = place([0, 3, 1, 4]);
  expect([...between.slots.keys()]).toEqual(["1"]);
  expect(between.tail).toEqual([]);
  const after = place([0, 3, 1]);
  expect(after.slots.size).toBe(0);
  expect(after.tail).toEqual([story]);
  expect(place([0, 3]).tail).toEqual([]);
});

test.each(["Mixed", "Latest", "Trending"] as const)(
  "%s rejects publisher ads on Home and World without blocking the outlet's reporting",
  (sort) => {
    const stories = [
      { ...article("title", ["anime"]), title: "Shop now and get 50% off" },
      {
        ...article("summary", ["anime"]),
        summary: "Use my code FANS for 20% off.",
      },
      {
        ...article("disclosed", ["anime"]),
        title: "[Sponsored] Watch the new series",
      },
      article("category", ["anime", "Sponsored Content"]),
      {
        ...article("report", ["anime"]),
        title: "News report: How the anime ad campaign worked",
        summary: "The ad says “Shop now and get 50% off”.",
      },
      {
        ...article("review", ["anime"]),
        title: "An independent anime product review",
        url: "https://example.org/shop/collection",
      },
    ];
    const opens = Object.fromEntries(stories.map((story) => [story.key, 500]));
    for (const home of [true, false]) {
      const ranked = rankArticles(
        stories,
        context,
        opens,
        new Map(),
        now,
        home,
        new Set(),
        sort
      );
      expect(ranked.map((story) => story.key).toSorted()).toEqual([
        "report",
        "review",
      ]);
    }
  }
);

test("World Trending uses independent activity and Latest uses publication time", () => {
  const items = [
    { ...article("views", []), viewCount: 90_000 },
    { ...article("opens", [], "wired"), published: now - 60_000 },
    {
      ...article("discussion", [], "hackernews"),
      published: now - 3_600_000,
      hnId: 44,
      points: 400,
      comments: 50,
    },
    {
      ...article("fake", [], "bbc"),
      hnId: 42,
      points: 600,
      published: now - 7_200_000,
    },
    { ...article("old", []), published: now - 93 * 86_400_000 },
  ];
  const rank = (sort: "Latest" | "Trending") =>
    rankArticles(
      items,
      undefined,
      { views: 9, opens: 11, old: 500 },
      new Map(),
      now,
      false,
      new Set(),
      sort
    ).map((item) => item.key);
  expect(rank("Trending")).toEqual(["discussion", "opens"]);
  expect(rank("Latest")).toEqual(["views", "opens", "discussion", "fake"]);
});

test("Trending search finds quiet stories without bypassing exclusions or loosening directory eligibility", () => {
  const items = [
    article("quiet", ["anime"]),
    { ...article("small", ["anime"], "hackernews"), hnId: 81, points: 3 },
    article("avoided", ["sports"]),
    article("hidden", ["anime"]),
  ];
  const rank = (search: boolean) =>
    rankArticles(
      items,
      context,
      {},
      new Map([["hidden", -1]]),
      now,
      false,
      new Set(),
      "Trending",
      search
    )
      .map((item) => item.key)
      .toSorted();
  expect(rank(false)).toEqual([]);
  expect(rank(true)).toEqual(["quiet", "small"]);
});

test("Home can find active matching stories beyond a quiet or promotional first sample", () => {
  const quiet = Array.from({ length: 800 }, (_, i) =>
    article(String(i), ["anime"])
  );
  const active = { ...article("active", ["anime"]), published: now - 1000 };
  const items = [...quiet, active, article("unrelated", ["politics"])];
  const candidates = homeCandidates(items, context, now, "Trending");
  const ranked = rankArticles(
    candidates,
    context,
    { active: 25, unrelated: 900 },
    new Map(),
    now,
    true,
    new Set(),
    "Trending"
  );
  expect(ranked.map((story) => story.key)).toEqual(["active"]);
  const ads = quiet.map((story) => ({ ...story, title: "Buy now for $10" }));
  expect(homeCandidates([...ads, active], context, now, "Latest")).toEqual([
    active,
  ]);
});

test("Home Trending requires direct topic evidence and honors ambiguous alias qualifiers", () => {
  const selected = {
    ...context,
    selected: { ...context.selected, interests: ["space flight"] },
    topicScope: {
      version: "fixture",
      aliases: { "space flight": ["launch"] },
      interests: { "space flight": ["launch", "travel"] },
      qualifiers: { "space flight": ["space", "flight"] },
      avoided: {},
    },
  };
  const entries = [
    {
      ...article("product", ["launch"]),
      title: "A new phone launches tomorrow",
    },
    {
      ...article("alias", ["launch"]),
      title: "Space flight research takes off",
    },
    { ...article("neighbor", ["travel"]), title: "A guide to train journeys" },
  ];
  const opens = { product: 300, alias: 12, neighbor: 800 };
  const ranked = rankArticles(
    entries,
    selected,
    opens,
    new Map(),
    now,
    true,
    new Set(),
    "Trending"
  );
  expect(ranked.map((story) => story.key)).toEqual(["alias"]);
  const candidates = homeCandidates(entries, selected, now, "Trending");
  expect(candidates.map((story) => story.key)).not.toContain("neighbor");
});

test("a large HN reply count alone cannot outrank sustained endorsements", () => {
  const entries = [
    {
      ...article("argument", [], "hackernews"),
      hnId: 42,
      points: 1,
      comments: 2000,
    },
    {
      ...article("endorsed", [], "hackernews"),
      hnId: 43,
      points: 30,
      comments: 6,
    },
  ];
  expect(
    rankArticles(
      entries,
      undefined,
      {},
      new Map(),
      now,
      false,
      new Set(),
      "Trending"
    ).map((story) => story.key)
  ).toEqual(["endorsed", "argument"]);
});

test("Home reserves a candidate for every matching publisher in a crowded window", () => {
  const stories = Array.from({ length: 1000 }, (_, index) =>
    article(String(index), ["anime"])
  );
  for (const source of sources) {
    stories.push({
      ...article(source, ["anime"], source),
      published: now - 60_000,
    });
  }
  const pool = homeCandidates(stories, context, now);
  expect(pool).toHaveLength(512);
  expect(new Set(pool.map((row) => row.source)).size).toBe(sources.length);
});

const approved = (items: WorldStory[]) => Promise.resolve(items);
test("coverage needs distinct articles, ages out and reserves one example per outlet", async () => {
  const rows = [
    article("first", ["anime"]),
    {
      ...article("second", ["anime"], "verge"),
      title: "Anime studio opens in Tokyo",
    },
  ];
  const coverage = await editionTrends(
    rows,
    context,
    new Map(),
    now,
    true,
    approved
  );
  expect([...coverage.keys()].toSorted()).toEqual(["first", "second"]);
  const voted = await editionTrends(
    rows,
    context,
    new Map([["second", -1]]),
    now,
    true,
    approved
  );
  expect(voted.size).toBe(0);
  const aged = await editionTrends(
    rows,
    context,
    new Map(),
    now + 49 * 3_600_000,
    true,
    approved
  );
  expect(aged.size).toBe(0);
  const duplicate = await editionTrends(
    [rows[0], { ...rows[1], title: rows[0].title }],
    context,
    new Map(),
    now,
    true,
    approved
  );
  expect(duplicate.size).toBe(0);
  expect(
    rankArticles(
      rows,
      context,
      {},
      new Map(),
      now,
      true,
      new Set(),
      "Trending",
      false,
      coverage
    )
  ).toHaveLength(2);
});

test("coverage verifies only potential evidence, including repeated updates from the same publisher", async () => {
  const rows = [
    { ...article("lead", ["Robotics"]), title: "First observation" },
    { ...article("second", ["Robotics"]), title: "Second observation" },
    { ...article("third", ["Robotics"]), title: "Third observation" },
    { ...article("alone", ["Geology"]), title: "A different subject" },
    { ...article("generic", ["Science"]), title: "Generic category" },
    {
      ...article("expired", ["Robotics"]),
      title: "Old news",
      published: now - 49 * 3_600_000,
    },
  ];
  const scores = await editionTrends(
    rows,
    undefined,
    new Map(),
    now,
    false,
    (evidence) => {
      expect(evidence.map((item) => item.key)).toEqual([
        "lead",
        "second",
        "third",
      ]);
      return Promise.resolve(evidence.filter((item) => item.key !== "third"));
    }
  );
  expect(scores.size).toBe(0);
});

test("a one-interest profile admits actual publisher subjects and short informative titles, never source branding alone", () => {
  const selected = {
    ...context,
    selected: { ...context.selected, interests: ["anime"] },
  };
  const entries = [
    article("combo", ["Anime & Manga"], "variety"),
    { ...article("title", [], "guardian"), title: "Anime releases delayed" },
    { ...article("nothing", []), title: "The latest gaming reviews" },
    article("avoid", ["Anime; Sports"], "variety"),
    article("unrelated", ["Animation"], "bbc"),
  ];
  const pool = homeCandidates(entries, selected, now);
  expect(
    rankArticles(pool, selected, {}, new Map(), now, true)
      .map((item) => item.key)
      .toSorted()
  ).toEqual(["combo", "title"]);
  const muted = homeCandidates(
    entries,
    selected,
    now,
    "Mixed",
    new Set(["variety"])
  );
  expect(muted.map((item) => item.key)).toEqual(["title"]);
  expect(
    homeCandidates(
      entries,
      {
        ...selected,
        preferences: { ...selected.preferences, contentLanguages: ["fr"] },
      },
      now
    )
  ).toEqual([]);
});

test("both Home clients carry validated preferences and reserve five stories among twenty complete threads", () => {
  const prefs = parseOutletPrefs(
    JSON.stringify({
      muted: ["bbc", "bbc", "unknown"],
      pinned: ["nasa", "bbc"],
    })
  );
  expect(worldHomeParams("everyday", "Mixed", prefs)).toEqual({
    home: "1",
    edition: "2",
    profile: "everyday",
    sort: "Mixed",
    muted: "bbc",
    pinned: "nasa",
  });
  expect(parseOutletPrefs("{broken")).toEqual({ muted: [], pinned: [] });
  const rows = Array.from({ length: 20 }, (_, i) => i);
  const articles = rows.map((i) => article(String(i), ["Anime"]));
  const result = homeSlots(
    rows,
    articles,
    String,
    () => [],
    () => true
  );
  expect([...result.slots.keys()]).toEqual(["2", "6", "10", "14", "18"]);
  expect(needsHomeStories(36, 10)).toBe(true);
  expect(needsHomeStories(35, 10)).toBe(false);
});

test("sustained RSS reporting admits distinct updates but cannot manufacture a parent topic", async () => {
  const stories = Array.from({ length: 12 }, (_, hours) => ({
    ...article(String(hours), ["Anime"]),
    published: now - hours * 3_600_000,
    title: `Studio dispatch number ${hours}`,
    matched: ["Technology"],
  }));
  expect(recentCoverage(stories, now).map(({ topic }) => topic)).toEqual([
    "anime",
  ]);
  const sustained = await editionTrends(
    stories,
    context,
    new Map(),
    now,
    true,
    approved
  );
  expect([...sustained.keys()]).toEqual(["0", "3", "6"]);
  const quieter = await editionTrends(
    stories.slice(0, 5),
    context,
    new Map(),
    now,
    true,
    approved
  );
  expect(quieter.size).toBe(1);
  const burst = await editionTrends(
    stories.map((item) => ({ ...item, published: now })),
    context,
    new Map(),
    now,
    true,
    approved
  );
  expect(burst.size).toBe(1);
});

test("ranked Home interrupts Bluesky runs with eligible news while preserving sparse tails and chronological Latest", () => {
  const rows = Array.from({ length: 20 }, (_, i) => i);
  const articles = rows
    .slice(0, 10)
    .map((i) =>
      article(String(i), ["anime"], i % 2 ? "animecorner" : "anitrendz")
    );
  const place = (news: WorldStory[], chronological = false) =>
    homeSlots(
      rows,
      news,
      String,
      () => [],
      () => true,
      chronological ? () => new Date(now + 3_600_000).toISOString() : undefined,
      () => "bluesky"
    );
  const mixed = place(articles);
  expect([...mixed.slots.keys()]).toEqual([
    "1",
    "3",
    "5",
    "7",
    "9",
    "11",
    "13",
    "15",
    "17",
    "19",
  ]);
  expect(mixed.tail).toHaveLength(0);
  expect(place(articles.slice(0, 2)).slots.size).toBe(2);
  expect(place(articles, true).slots.size).toBe(0);
  expect(needsHomeStories(18, 10, 18)).toBe(true);
  const legacy = [...articles, article("original", ["Anime"])];
  expect(publisherEdition(legacy, null)).toEqual([legacy.at(-1)]);
  expect(publisherEdition(legacy, null)).toBe(publisherEdition(legacy, "1"));
  expect(publisherEdition(legacy, "2")).toBe(legacy);
});

test("editorial suffixes match a chosen subject even after skips on an incidental category", () => {
  const focused = {
    ...context,
    profile: { ...context.profile, negativeTagWeights: { news: 0.2 } },
  };
  const entries = [
    {
      ...article("corner", ["Anime News", "News"], "animecorner"),
      title: "Next season confirmed",
    },
    {
      ...article("other", ["Sports News"], "guardian"),
      title: "Championship schedule",
    },
    article("muted", ["Anime Features"], "variety"),
    article("direct", ["Anime"], "anime"),
    article("vote", ["Anime Reviews"], "anitrendz"),
  ];
  const pool = homeCandidates(
    entries,
    focused,
    now,
    "Mixed",
    new Set(["variety"])
  );
  const ranked = rankArticles(
    pool,
    focused,
    {},
    new Map([["vote", -1]]),
    now,
    true
  );
  expect(ranked.map((item) => item.key)).toEqual(["direct", "corner"]);
  expect(ranked[1]?.matched).toEqual(["anime"]);
});

test("focused profiles exclude indirect matches from both World sampling and scoring", () => {
  const root = crypto.randomUUID();
  const edition = [{ ...article("other", []), title: "Independent reporting" }];
  const focused = {
    ...context,
    selected: {
      ...context.selected,
      interests: [root],
      exploration: "focused" as const,
    },
  };
  const adaptive = {
    ...context,
    selected: { ...context.selected, interests: [root] },
  };
  const vectors = new Map(
    Array.from(
      { length: 50 },
      (_, i) => [String(i), new Float32Array([0, 1])] as const
    )
  );
  const anchor = new Float32Array([1, 0]);
  vectors.set(JSON.stringify(["other", "Independent reporting"]), anchor);
  installSegment("world", vectors, new Map([[root, anchor]]), Date.now());
  try {
    expect(homeCandidates(edition, adaptive, now)).toHaveLength(1);
    expect(homeCandidates(edition, focused, now)).toHaveLength(0);
    expect(
      rankArticles(edition, adaptive, {}, new Map(), now, true)
    ).toHaveLength(1);
    expect(
      rankArticles(edition, focused, {}, new Map(), now, true)
    ).toHaveLength(0);
  } finally {
    installSegment("world", new Map(), new Map(), Date.now());
  }
});

test("Mixed rewards a relevant less frequent outlet without changing Latest or forcing in stale stories", () => {
  const items = Array.from({ length: 20 }, (_, i) => ({
    ...article(String(i), ["anime"]),
    title: crypto.randomUUID(),
    published: now - i * 60_000,
  }));
  items.push(
    {
      ...article("rare", ["anime"], "guardian"),
      title: crypto.randomUUID(),
      published: now - 24 * 3_600_000,
    },
    {
      ...article("older", ["anime"], "variety"),
      title: crypto.randomUUID(),
      published: now - 24 * 30 * 3_600_000,
    }
  );
  const mixed = rankArticles(items, context, {}, new Map(), now, true);
  const latest = rankArticles(
    items,
    context,
    {},
    new Map(),
    now,
    true,
    new Set(),
    "Latest"
  );
  expect(mixed.slice(0, 5).some((row) => row.key === "rare")).toBe(true);
  expect(latest.findIndex((row) => row.key === "rare")).toBe(20);
  expect(mixed.slice(0, 10).some((row) => row.key === "older")).toBe(false);
});

test("edition coverage matches the reference scan under ties, exclusions and missing evidence", async () => {
  const records = Array.from({ length: 240 }, (_, i) => ({
    ...article(
      String(i),
      [i % 3 ? "Robotics" : "Astronomy"],
      i % 2 ? "verge" : "anime"
    ),
    title: `Research dispatch for an independent release ${Math.floor(i / 2)}`,
    published: now - Math.floor(i / 3) * 3_600_000,
    url: `https://example.org/${i % 9 === 0 ? i - 1 : i}`,
  }));
  const votes = new Map([
    ["2", -1],
    ["8", -1],
  ]);
  const removed = new Set(
    records.filter((_, i) => i % 11 === 0).map((row) => row.key)
  );
  const retained = (row: WorldStory) => !removed.has(row.key);
  const verify = (list: WorldStory[]) => Promise.resolve(list.filter(retained));
  const recent = records.filter(
    (row) =>
      row.published >= now - 48 * 3_600_000 && row.published <= now + 60_000
  );
  const ranked = scoreArticles(
    recent,
    undefined,
    {},
    votes,
    now,
    false,
    new Set(),
    "Latest"
  );
  const reference = coverageGroups(
    ranked.map((row) => row.post.item),
    now
  );
  const expected = coverageScores(
    supportedCoverage(
      reference,
      now,
      new Set(recent.filter(retained).map((row) => row.key))
    )
  );
  expect(expected.size).toBeGreaterThan(0);
  expect(
    await editionTrends(records, undefined, votes, now, false, verify)
  ).toEqual(expected);
  const withdrawn = await editionTrends(
    records,
    undefined,
    votes,
    now,
    false,
    () => Promise.resolve([])
  );
  expect(withdrawn.size).toBe(0);
});
