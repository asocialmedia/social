import {
  mixStories,
  outlets,
  outletThemes,
  outletsInCategory,
  sources,
  worldCategories,
} from "./world-stories";
import type { Outlet, WorldStory } from "./world-stories";

export const worldSorts = [
  "Mixed",
  "Latest",
  "Trending",
  "Most opened",
  "Oldest",
] as const;
export type WorldSort = (typeof worldSorts)[number];

export const worldSortDescriptions: Record<WorldSort, string> = {
  Mixed: "Default order for the selected sources",
  Latest: "Newest stories first",
  Trending: "Today’s opens weighted by story age",
  "Most opened": "Most opens on World today",
  Oldest: "Oldest stories first",
};

// Sort only fresh arrays. Hermes on Android does not provide Array.prototype.toSorted.
export function worldSourceGroups() {
  return worldCategories
    .filter((category) => category !== "All")
    .map((category) => {
      const group = [...outletsInCategory(category)];
      group.sort((a, b) => outlets[a].localeCompare(outlets[b]));
      return { category, outlets: group };
    });
}

export function worldOutletOptions(
  query: string,
  pinned: ReadonlySet<Outlet>,
  muted: ReadonlySet<Outlet>
) {
  const q = query.trim().toLowerCase();
  const matches = sources.filter(
    (id) =>
      !q ||
      [outlets[id], outletThemes[id].category, outletThemes[id].group].some(
        (text) => text.toLowerCase().includes(q)
      )
  );
  const rank = (id: Outlet) => Number(muted.has(id)) - Number(pinned.has(id));
  matches.sort((a, b) => rank(a) - rank(b));
  return matches;
}

function escapeRegex(value: string) {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
}

function scoreStoryMatch(
  story: WorldStory,
  lowerQuery: string,
  terms: string[],
  wordPatterns: RegExp[]
) {
  const outletLabel = outlets[story.source].toLowerCase();
  const title = story.title.toLowerCase();
  const summary = story.summary.toLowerCase();
  const author = story.author.toLowerCase();
  const tags = story.tags.map((tag) => tag.toLowerCase());
  const url = story.url.toLowerCase();
  const fullText = [outletLabel, title, summary, author, ...tags, url].join(
    " "
  );
  if (!terms.every((term) => fullText.includes(term))) {
    return -1;
  }
  let relevance = 0;
  if (lowerQuery.length >= 2 && title.includes(lowerQuery)) {
    relevance += 16;
  }
  if (terms.length > 1 && terms.every((term) => title.includes(term))) {
    relevance += 8;
  }
  for (let i = 0; i < terms.length; i += 1) {
    const term = terms[i];
    const pattern = wordPatterns[i];
    if (title.includes(term)) {
      relevance += pattern.test(title) ? 4 : 2;
    }
    if (
      outletLabel === term ||
      author === term ||
      tags.some((tag) => tag === term)
    ) {
      relevance += 3;
    } else if (
      outletLabel.includes(term) ||
      author.includes(term) ||
      tags.some((tag) => tag.includes(term))
    ) {
      relevance += 1.5;
    }
    if (summary.includes(term)) {
      relevance += pattern.test(summary) ? 1.5 : 0.75;
    }
    if (url.includes(term)) {
      relevance += 0.5;
    }
  }
  return relevance;
}

export function searchWorld(
  stories: WorldStory[],
  source: Outlet | "all",
  query: string
) {
  const lowerQuery = query.trim().toLowerCase().replaceAll(/\s+/gu, " ");
  const terms = lowerQuery ? lowerQuery.split(" ") : [];
  const scoped =
    source === "all"
      ? stories
      : stories.filter((story) => story.source === source);
  if (!terms.length) {
    return source === "all" ? mixStories(scoped) : scoped;
  }
  const wordPatterns = terms.map(
    (term) => new RegExp(String.raw`\b${escapeRegex(term)}`, "u")
  );
  const scored: { story: WorldStory; relevance: number }[] = [];
  for (const story of scoped) {
    const relevance = scoreStoryMatch(story, lowerQuery, terms, wordPatterns);
    if (relevance >= 0) {
      scored.push({ story, relevance });
    }
  }
  return scored
    .toSorted(
      (a, b) =>
        b.relevance - a.relevance || b.story.published - a.story.published
    )
    .map((entry) => entry.story);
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
  const ranked = stories.filter((story) => score(story) > 0);
  ranked.sort((a, b) => score(b) - score(a));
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
            : {}),
          "Posted today": stories.filter(
            (story) => story.published > updated - 86_400_000
          ).length,
        }),
  };

  return { popular, ranked, stats, score };
}
