import type { HNStory } from "@asm/aggregator/hackernews";

export const outlets = {
  bbc: "BBC News",
  atlantic: "The Atlantic",
  nasa: "NASA",
  anime: "Anime News Network",
  eurogamer: "Eurogamer",
  variety: "Variety",
  lobsters: "Lobste.rs",
  science: "ScienceDaily",
  hackernews: "Hacker News",
};
export type Outlet = keyof typeof outlets;
export const sources = Object.keys(outlets) as Outlet[];

export interface WorldStory {
  key: string;
  source: Outlet;
  title: string;
  url: string;
  published: number;
  summary: string;
  author: string;
  tags: string[];
  image?: string;
  media?: { kind: "video" | "audio"; url: string };
  discussion?: string;
  hnId?: number;
  points?: number;
  comments?: number;
}

// One turn per outlet per round. The freshest remaining lead goes first.
export function mixStories(stories: WorldStory[]) {
  const queues = sources.map((source) =>
    stories
      .filter((story) => story.source === source)
      .toSorted((a, b) => b.published - a.published)
  );
  const seen = new Set<string>();
  const result: WorldStory[] = [];
  while (queues.some((queue) => queue.length)) {
    queues.sort((a, b) => (b[0]?.published ?? 0) - (a[0]?.published ?? 0));
    for (const queue of queues) {
      const story = queue.shift();
      if (story && !seen.has(story.url)) {
        seen.add(story.url);
        result.push(story);
      }
    }
  }
  return result;
}

export function fromHackerNews(story: HNStory): WorldStory {
  const discussion = `https://news.ycombinator.com/item?id=${story.id}`;
  const url =
    story.url && /^https?:\/\//i.test(story.url) && URL.canParse(story.url)
      ? story.url
      : discussion;
  return {
    author: story.by,
    comments: story.descendants,
    discussion,
    hnId: story.id,
    key: String(story.id),
    points: story.score,
    published: story.time * 1000,
    source: "hackernews",
    summary: "",
    tags: [],
    title: story.title,
    url,
  };
}
