import { expect, test } from "bun:test";

import { parseStoredEmbeds } from "@/lib/link-embeds/shared";

import { normalizePostData } from "./post-normalize";
import { worldPostView } from "./presentation";

test("World stories retain the publisher, preview, and local discussion in the feed card", () => {
  const story = {
    source: "anime" as const,
    key: "a".repeat(64),
    title: "Premiere",
    summary: "New season",
    author: "Editor",
    tags: ["Anime", "Anime", "New season"],
    published: 1_700_000_000_000,
    url: "https://www.animenewsnetwork.com/news/1",
    image: "https://example.org/news.jpg",
    eddies: 3,
    amplifications: 4,
    comments: 70,
  };
  const post = normalizePostData(worldPostView(story, "/world/anime.png"));
  expect(post).toMatchObject({
    id: `world:${story.key}`,
    content: story.summary,
    user: {
      username: "animenewsnetwork.com",
      displayName: "Anime News Network",
      avatarUrl: "/world/anime.png",
    },
    _count: { comments: 3, vote: 4 },
  });
  expect(post.tags.map((tag) => tag.name)).toEqual(["Anime", "New_season"]);
  expect(parseStoredEmbeds(post.embeds)).toMatchObject([
    { title: story.title, url: story.url, imageUrl: story.image },
  ]);
  expect(post.external).toBeUndefined();
});
