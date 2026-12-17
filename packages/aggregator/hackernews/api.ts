import ky from "ky";

import { hackerNewsCache } from "./cache";
import { checkRateLimit } from "./rate-limiter";
import { HackerNewsError } from "./types";
import type { FetchStoriesOptions, HNApiResponse, HNStory } from "./types";

const HN_API_BASE = "https://hacker-news.firebaseio.com/v0";
const DEFAULT_TIMEOUT = 5000;

async function fetchWithRateLimit<T>(
  identifier: string,
  fn: () => Promise<T>
): Promise<T> {
  const canProceed = await checkRateLimit(identifier);
  if (!canProceed) {
    throw new HackerNewsError("Rate limit exceeded", { statusCode: 429 });
  }
  return fn();
}

function getResponseStatus(error: unknown): number | undefined {
  if (error && typeof error === "object" && "response" in error) {
    return (error as { response?: { status?: number } }).response?.status;
  }
  return undefined;
}

export class HackerNewsAPI {
  private readonly client: typeof ky;

  constructor() {
    this.client = ky.create({
      prefix: HN_API_BASE,
      retry: {
        limit: 3,
        retryOnTimeout: true,
        methods: ["GET"],
        statusCodes: [408, 429, 500, 502, 503, 504],
      },
      timeout: DEFAULT_TIMEOUT,
    });
  }

  async fetchTopStories(refresh = false): Promise<number[]> {
    try {
      const cachedStories = refresh ? [] : await hackerNewsCache.getStories();
      if (cachedStories.length > 0) {
        return cachedStories;
      }

      const stories = await fetchWithRateLimit("topstories", () =>
        this.client.get("topstories.json").json<number[]>()
      );

      if (!refresh) {
        await hackerNewsCache.setStories(stories);
      }
      return stories;
    } catch (error) {
      if (error instanceof HackerNewsError) {
        throw error;
      }
      throw new HackerNewsError("Failed to fetch top stories", {
        cause: error,
        statusCode: getResponseStatus(error),
      });
    }
  }

  async fetchStory(id: number, refresh = false): Promise<HNStory> {
    try {
      const cachedStory = refresh ? null : await hackerNewsCache.getStory(id);
      if (cachedStory) {
        return cachedStory;
      }

      const story = await fetchWithRateLimit(`story:${id}`, () =>
        this.client.get(`item/${id}.json`).json<HNStory>()
      );

      if (!story) {
        throw new HackerNewsError(`Story ${id} not found`, { statusCode: 404 });
      }

      await hackerNewsCache.setStory(story);
      return story;
    } catch (error) {
      if (error instanceof HackerNewsError) {
        throw error;
      }
      throw new HackerNewsError(`Failed to fetch story ${id}`, {
        cause: error,
        statusCode: getResponseStatus(error),
      });
    }
  }

  async fetchStories({
    page,
    limit,
    search,
    sort = "score",
    type = "all",
    identifier = "anonymous",
  }: FetchStoriesOptions): Promise<HNApiResponse> {
    try {
      if (identifier) {
        const canProceed = await checkRateLimit(identifier);
        if (!canProceed) {
          throw new HackerNewsError("Rate limit exceeded", { statusCode: 429 });
        }
      }

      const allStories = await this.fetchTopStories();
      const start = page * limit;
      const end = start + limit;
      const pageIds = allStories.slice(start, end);

      const cachedStories = await hackerNewsCache.getMultipleStories(pageIds);
      const missingIds = pageIds.filter((id) => !cachedStories[id]);

      const newStories = await Promise.all(
        missingIds.map((id) => this.fetchStory(id))
      );

      let stories = [...Object.values(cachedStories), ...newStories];

      if (type !== "all") {
        stories = stories.filter((story) => story.type === type);
      }

      if (search) {
        const searchLower = search.toLowerCase();
        stories = stories.filter(
          (story) =>
            story.title.toLowerCase().includes(searchLower) ||
            story.by.toLowerCase().includes(searchLower)
        );
      }

      stories.sort((a, b) => {
        switch (sort) {
          case "time": {
            return b.time - a.time;
          }
          case "comments": {
            return b.descendants - a.descendants;
          }
          default: {
            return b.score - a.score;
          }
        }
      });

      return {
        hasMore: end < allStories.length,
        stories,
        total: allStories.length,
      };
    } catch (error) {
      if (error instanceof HackerNewsError) {
        throw error;
      }
      throw new HackerNewsError("Failed to fetch stories", {
        cause: error,
        statusCode: getResponseStatus(error),
      });
    }
  }

  async refreshCache(): Promise<void> {
    try {
      // Refresh in place so a failed request leaves the previous backup available.
      const stories = await this.fetchTopStories(true);
      const firstPageIds = stories.slice(0, 30);
      let refreshed = 0;
      let failure: PromiseRejectedResult | undefined;
      for (let offset = 0; offset < firstPageIds.length; offset += 5) {
        // oxlint-disable-next-line no-await-in-loop -- cap simultaneous requests to Firebase.
        const batch = await Promise.allSettled(
          firstPageIds
            .slice(offset, offset + 5)
            .map((id) => this.fetchStory(id, true))
        );
        for (const result of batch) {
          if (result.status === "fulfilled") {
            refreshed += 1;
          } else {
            failure = result;
          }
        }
      }
      if (!refreshed) {
        throw failure?.reason ?? new Error("No stories available");
      }
      await hackerNewsCache.setStories(stories);
    } catch (error) {
      throw new HackerNewsError("Failed to refresh cache", {
        cause: error,
        statusCode: getResponseStatus(error),
      });
    }
  }
}

export const hackerNewsAPI = new HackerNewsAPI();
