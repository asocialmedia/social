import { mixStories, outlets } from "./world-stories";
import type { Outlet, WorldStory } from "./world-stories";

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

export function worldStats(
  stories: WorldStory[],
  selected: Outlet | "all",
  opens: Record<string, number>,
  updated: number
) {
  const all = selected === "all";
  const hn = selected === "hackernews";
  const score = (story: WorldStory) =>
    hn ? (story.points ?? 0) : (opens[story.key] ?? 0);
  const ranked = stories
    .filter((story) => score(story) > 0)
    .toSorted((a, b) => score(b) - score(a));
  const popular = ranked.length ? ranked : stories;
  const stats = {
    Stories: stories.length,
    ...(hn
      ? {
          Points: stories.reduce((sum, story) => sum + score(story), 0),
          Comments: stories.reduce(
            (sum, story) => sum + (story.comments ?? 0),
            0
          ),
        }
      : {
          ...(all
            ? { Sources: new Set(stories.map((story) => story.source)).size }
            : {
                "Last 24h": stories.filter(
                  (story) => story.published > updated - 86_400_000
                ).length,
              }),
          "Opens today": stories.reduce((sum, story) => sum + score(story), 0),
        }),
  };

  return { popular, ranked, stats, score };
}
