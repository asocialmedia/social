import type { HNStory } from "@asm/aggregator/hackernews";
import { worldImageUrl } from "@asm/ui/lib/world-stories";
import type { WorldStory } from "@asm/ui/lib/world-stories";

export * from "@asm/ui/lib/world-stories";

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

// Keep publisher media locations inside the downloader. Audio and video open at the article.
export function publicStory<T extends WorldStory>(story: T) {
  return {
    ...story,
    image: story.image ? worldImageUrl(story.key) : undefined,
    media: story.media ? { kind: story.media.kind, url: story.url } : undefined,
  };
}
