import { expect, test } from "bun:test";

import { defaultNetworkPreferences } from "@asm/protocols/discovery";
import {
  freshWorldStories,
  homeSlots,
  uniqueArticles,
} from "@asm/ui/lib/world-stories";
import type { WorldStory } from "@asm/ui/lib/world-stories";

import { homeCandidates, rankArticles } from "./ranking";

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
test("only RSS tags qualify for Home and exclusions take precedence", () => {
  const entries = [
    article("a", ["Anime"]),
    article("b", []),
    article("c", ["Anime", "Sports"]),
    article("d", ["anime"]),
    article("e", ["unrelated"]),
    article("f", ["space"], "nasa"),
    { ...article("old", ["Anime"]), published: now - 8 * 86_400_000 },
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
  const slots = homeSlots(
    Array.from({ length: 12 }, (_, i) => String(i)),
    list,
    (id) => id,
    (id) => (id === "0" ? [copy.url] : []),
    (id) => id !== "3"
  );
  expect([...slots.keys()]).toEqual(["4", "10"]);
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
