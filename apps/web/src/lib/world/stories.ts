import type { HNStory } from "@asm/aggregator/hackernews";
import { maxFeedHistoryMs } from "@asm/protocols/discovery";
import { worldImageUrl } from "@asm/ui/lib/world-stories";
import type { WorldStory } from "@asm/ui/lib/world-stories";

export * from "@asm/ui/lib/world-stories";

// Preserve input priority, with one representative per available UTC date.
// This keeps busy publishers from evicting every older article at the count cap.
export function boundedStories(
  items: WorldStory[],
  limit: number,
  now: number,
  eligible?: (item: WorldStory) => boolean
) {
  if (items.length <= limit) {
    return eligible ? items.filter(eligible) : items;
  }
  const dates = new Set<number>();
  const reserved = new Set<WorldStory>();
  for (const item of items) {
    if (item.published < now - maxFeedHistoryMs || item.published > now) {
      continue;
    }
    const date = Math.floor(item.published / 86_400_000);
    if (!dates.has(date) && (!eligible || eligible(item))) {
      dates.add(date);
      reserved.add(item);
      if (reserved.size === limit) {
        break;
      }
    }
  }
  for (const item of items) {
    if (reserved.size >= limit) {
      break;
    }
    if (!eligible || eligible(item)) {
      reserved.add(item);
    }
  }
  return items.filter((item) => reserved.has(item));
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

// Keep publisher media locations inside the downloader. Audio and video open at the article.
export function publicStory<T extends WorldStory>(story: T) {
  return {
    ...story,
    image: story.image ? worldImageUrl(story.key) : undefined,
    media: story.media ? { kind: story.media.kind, url: story.url } : undefined,
  };
}
