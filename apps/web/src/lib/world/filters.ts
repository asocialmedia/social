import { mixStories, outlets } from "./stories";
import type { Outlet, WorldStory } from "./stories";

export const worldSorts = [
  "Mixed",
  "Latest",
  "Trending",
  "Most opened",
  "Oldest",
] as const;
export type WorldSort = (typeof worldSorts)[number];

export function searchWorld(
  stories: WorldStory[],
  source: Outlet | "all",
  query: string
) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = stories.filter((story) => {
    if (source !== "all" && source !== story.source) {
      return false;
    }
    if (!terms.length) {
      return true;
    }
    const text = [
      outlets[story.source],
      story.title,
      story.summary,
      story.author,
      ...story.tags,
      story.url,
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  return source === "all" ? mixStories(matches) : matches;
}

const newest = (a: WorldStory, b: WorldStory) => b.published - a.published;

export function sortWorld(
  stories: WorldStory[],
  sort: WorldSort,
  opens: Record<string, number>,
  now: number
) {
  if (sort === "Mixed") {
    return stories;
  }

  if (sort === "Latest") {
    return stories.toSorted(newest);
  }
  if (sort === "Oldest") {
    return stories.toSorted(
      (a, b) => (a.published || Infinity) - (b.published || Infinity)
    );
  }

  // Use the same daily activity signal for every publisher. Trending halves its weight after six hours.
  function score(story: WorldStory) {
    const count = opens[story.key] ?? 0;
    if (sort === "Most opened") {
      return count;
    }
    const age = Math.max(0, now - story.published);
    return count / (1 + age / 21_600_000);
  }
  return stories.toSorted((a, b) => score(b) - score(a) || newest(a, b));
}
