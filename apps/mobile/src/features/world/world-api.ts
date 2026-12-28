import type { ExternalComment } from "@asm/protocols/discovery";
import {
  sources,
  worldRevision,
  readWorldPage,
} from "@asm/ui/lib/world-stories";
import type {
  WorldStory,
  WorldPage,
  WorldEntry,
} from "@asm/ui/lib/world-stories";

import type { ApiCallOptions } from "@/features/feed/lib/feed-api";
import {
  fetchHnBookmarkStates,
  setHnBookmark,
} from "@/features/hackernews/lib/hackernews-api";
import { withAuthHeaders } from "@/lib/network/auth-headers";
import { getWithTimeout } from "@/lib/network/http-get";

function safeUrl(value: unknown) {
  return typeof value === "string" && /^https?:\/\//i.test(value);
}

export function parseStories(data: unknown): WorldStory[] {
  if (!Array.isArray(data)) {
    throw new TypeError("World stories unavailable");
  }
  return data
    .filter((item): item is WorldStory => {
      if (!item || typeof item !== "object") {
        return false;
      }
      const story: Partial<WorldStory> = item;
      return (
        typeof story.key === "string" &&
        /^[a-f0-9]{64}$/.test(story.key) &&
        story.source !== undefined &&
        sources.includes(story.source) &&
        typeof story.title === "string" &&
        typeof story.summary === "string" &&
        typeof story.author === "string" &&
        Number.isFinite(story.published) &&
        Array.isArray(story.tags) &&
        story.tags.every((tag) => typeof tag === "string") &&
        safeUrl(story.url) &&
        (!story.discussion || safeUrl(story.discussion)) &&
        (!story.image || safeUrl(story.image)) &&
        (!story.media ||
          (["audio", "video"].includes(story.media.kind) &&
            safeUrl(story.media.url))) &&
        (!story.hnId || Number.isSafeInteger(story.hnId))
      );
    })
    .map((story) => {
      if (
        story.viewCount === undefined ||
        (Number.isSafeInteger(story.viewCount) && story.viewCount >= 0)
      ) {
        return story;
      }
      return { ...story, viewCount: undefined };
    });
}

function requestWorld(path: string, options: ApiCallOptions) {
  return getWithTimeout(
    options.apiBase + path,
    { headers: withAuthHeaders({}, options.cookie) },
    { baseFetch: options.baseFetch ?? fetch, timeoutMs: options.timeoutMs }
  );
}
async function read(path: string, options: ApiCallOptions) {
  const result = await requestWorld(path, options);
  if (!result.ok) {
    throw new Error(
      result.status === 429
        ? "Please wait before refreshing World."
        : "Couldn’t load World."
    );
  }
  return result.json();
}

export async function fetchWorld(
  options: ApiCallOptions,
  params: string,
  cursor?: string
): Promise<WorldPage> {
  const request = new URLSearchParams(params);
  request.set("edition", "2");
  const data = await readWorldPage(
    (token) =>
      requestWorld(
        `/api/world/page?${request}${token ? `&cursor=${encodeURIComponent(token)}` : ""}`,
        options
      ),
    cursor
  );
  return { ...data, stories: parseStories(data.stories) };
}

export async function worldAction(
  options: ApiCallOptions,
  key: string,
  body: object,
  story: WorldEntry
): Promise<WorldEntry | null> {
  const response = await (options.baseFetch ?? fetch)(
    `${options.apiBase}/api/world/actions?key=${key}${worldRevision(story)}`,
    {
      method: "POST",
      headers: withAuthHeaders(
        { "Content-Type": "application/json" },
        options.cookie
      ),
      body: JSON.stringify(body),
    }
  );
  if (!response.ok) {
    throw new Error("Couldn’t update story");
  }
  return response.status === 204 ? null : response.json();
}

export function fetchEddies(
  options: ApiCallOptions,
  key: string,
  offset: number
): Promise<{ items: ExternalComment[]; more: boolean }> {
  return read(`/api/world/actions?key=${key}&offset=${offset}`, options);
}

export async function fetchSavedWorld(options: ApiCallOptions) {
  return parseStories(await read("/api/world/bookmarks?edition=2", options));
}

export function savedKey(story: WorldStory) {
  return story.hnId ? `hn:${story.hnId}` : story.key;
}

export async function fetchSavedKeys(
  stories: WorldStory[],
  options: ApiCallOptions
) {
  const [keys, hn] = await Promise.all([
    read("/api/world/bookmarks?keys=1", options),
    fetchHnBookmarkStates(
      stories.flatMap((story) => (story.hnId ? [story.hnId] : [])),
      options
    ),
  ]);
  const saved = new Set<string>(keys);
  for (const [id, bookmarked] of Object.entries(hn)) {
    if (bookmarked) {
      saved.add(`hn:${id}`);
    }
  }
  return saved;
}

export async function setWorldBookmark(
  story: WorldStory,
  save: boolean,
  options: ApiCallOptions
) {
  if (story.hnId) {
    return setHnBookmark(story.hnId, save, options);
  }
  const response = await (options.baseFetch ?? fetch)(
    `${options.apiBase}/api/world/bookmarks?key=${encodeURIComponent(story.key)}${worldRevision(story)}`,
    {
      headers: withAuthHeaders({}, options.cookie),
      method: save ? "POST" : "DELETE",
    }
  );
  return response.ok;
}
