import ky from "ky";

import { hackerNewsCache, storyIds } from "./cache";
import { checkRateLimit } from "./rate-limiter";
import { HackerNewsError } from "./types";
import type { FetchStoriesOptions, HNApiResponse, HNStory } from "./types";

const HN_API_BASE = "https://hacker-news.firebaseio.com/v0";
const DEFAULT_TIMEOUT = 5000;
const indexKey = "asm:source:{hackernews:index}:v1";

async function fetchWithRateLimit<T>(
  identifier: string,
  fn: () => Promise<T>
): Promise<T> {
  const canProceed = await checkRateLimit(identifier, "upstream");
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

  private async loadIndex(signal: AbortSignal) {
    return storyIds.parse(
      await fetchWithRateLimit("topstories", () =>
        this.client.get("topstories.json", { signal }).json()
      )
    );
  }

  async fetchTopStories(signal?: AbortSignal): Promise<number[]> {
    try {
      return await hackerNewsCache.index.readWithSignal(
        indexKey,
        (deadline) => this.loadIndex(deadline),
        signal
      );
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

  async fetchStory(
    id: number,
    refresh = false,
    signal?: AbortSignal
  ): Promise<HNStory> {
    try {
      const result = await hackerNewsCache.stories.readWithSignal(
        `asm:source:{hackernews:story:${id}}:v1`,
        async (deadline) => {
          const story = await fetchWithRateLimit("items", () =>
            this.client
              .get(`item/${id}.json`, { signal: deadline })
              .json<HNStory | null>()
          );
          if (story?.id !== id || !story.title) {
            throw new HackerNewsError(`Story ${id} not found`, {
              statusCode: 404,
            });
          }
          return story;
        },
        signal,
        { refresh }
      );
      if (result.id !== id) {
        throw new HackerNewsError("Unexpected story identity", {
          statusCode: 502,
        });
      }
      return result;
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

  async fetchStories(
    {
      page,
      limit,
      search,
      sort = "score",
      type = "all",
      identifier = "anonymous",
    }: FetchStoriesOptions,
    signal?: AbortSignal
  ): Promise<HNApiResponse> {
    try {
      signal?.throwIfAborted();
      if (identifier) {
        const canProceed = await checkRateLimit(identifier);
        if (!canProceed) {
          throw new HackerNewsError("Rate limit exceeded", { statusCode: 429 });
        }
      }

      const allStories = await this.fetchTopStories(signal);
      const start = page * limit;
      const end = start + limit;
      const pageIds = allStories.slice(start, end);

      const results = await Promise.all(
        pageIds.map(async (id) => {
          try {
            return await this.fetchStory(id, false, signal);
          } catch (error) {
            if (error instanceof HackerNewsError && error.statusCode === 404) {
              return null;
            }
            throw error;
          }
        })
      );
      let stories = results.filter((item) => item !== null);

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
      await hackerNewsCache.index.readWithSignal(
        indexKey,
        async (signal) => {
          const stories = await this.loadIndex(signal);
          const firstPageIds = stories.slice(0, 30);
          let refreshed = 0;
          let failure: PromiseRejectedResult | undefined;
          for (let offset = 0; offset < firstPageIds.length; offset += 5) {
            signal.throwIfAborted();
            // oxlint-disable-next-line no-await-in-loop -- cap simultaneous requests to Firebase.
            const batch = await Promise.allSettled(
              firstPageIds
                .slice(offset, offset + 5)
                .map((id) => this.fetchStory(id, true, signal))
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
          return stories;
        },
        undefined,
        { refresh: true }
      );
    } catch (error) {
      throw new HackerNewsError("Failed to refresh cache", {
        cause: error,
        statusCode: getResponseStatus(error),
      });
    }
  }
}

export const hackerNewsAPI = new HackerNewsAPI();
