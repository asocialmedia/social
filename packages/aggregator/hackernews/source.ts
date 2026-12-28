import { defineSourceAdapter, hackerNewsCard } from "@asm/protocols/contracts";
import type { SourceAdapter } from "@asm/protocols/contracts";

import { hackerNewsAPI } from "./api";
import { HackerNewsError } from "./types";
import type { FetchStoriesOptions, HNStory } from "./types";

export const hackerNewsSource = defineSourceAdapter({
  source: "hackernews",
  async discover(options, { signal }) {
    const result = await hackerNewsAPI.fetchStories(options, signal);
    return {
      items: result.stories,
      total: result.total,
      cursor: result.hasMore ? String(options.page + 1) : null,
    };
  },
  async lookup(id, { signal }) {
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) {
      return null;
    }
    try {
      return await hackerNewsAPI.fetchStory(Number(id), false, signal);
    } catch (error) {
      if (error instanceof HackerNewsError && error.statusCode === 404) {
        return null;
      }
      throw error;
    }
  },
  card: hackerNewsCard,
} satisfies Omit<
  SourceAdapter<
    HNStory,
    FetchStoriesOptions,
    ReturnType<typeof hackerNewsCard>
  >,
  "capabilities"
>);
