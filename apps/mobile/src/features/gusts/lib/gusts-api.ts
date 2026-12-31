import { mastodonPostId } from "@asm/protocols/discovery";

import type { ApiCallOptions } from "@/features/feed/lib/feed-api";
import { FeedApiError } from "@/features/feed/lib/feed-api";
import type { FeedPost, PostsPage } from "@/features/feed/lib/feed-types";
import { normalizePostsData } from "@/features/feed/lib/feed-types";
import { appendNetworkQuery } from "@/features/network/lib/network-query";
// Gusts API layer, ported from web's client-gusts query and the routes it
// rides: GET /api/gusts (personalized / chronological / deep-link pages),
// POST /api/posts/visit (history), POST/DELETE /api/users/:id/followers,
// and POST/DELETE /api/recommendations/not-interested (the REST twin of
// web's hide/unhide server actions). Pure and injectable like feed-api:
// cookie, apiBase and baseFetch come from the caller, so it unit-tests on
// Bun without React Native.
import { withAuthHeaders } from "@/lib/network/auth-headers";
import { getWithTimeout } from "@/lib/network/http-get";

export type GustTab = "following" | "latest" | "personalized";

export function gustFeedSource(
  selected: "all" | "asm" | "bluesky" | "mastodon",
  initialId: string | null
): "all" | "asm" | "bluesky" | "mastodon" {
  if (!initialId) {
    return selected;
  }
  if (mastodonPostId.safeParse(initialId).success) {
    return "mastodon";
  }
  return initialId.startsWith("at://") ? "bluesky" : "asm";
}

// Web's default: For you when signed in, Latest for guests.
export function defaultGustTab(isLoggedIn: boolean): GustTab {
  return isLoggedIn ? "personalized" : "latest";
}

export function parseGustTab(value: unknown = null): GustTab | null {
  return value === "latest" || value === "personalized" || value === "following"
    ? value
    : null;
}

export interface GustsQuery {
  following?: boolean;
  cursor?: string | null;
  // Deep link: the first page leads with this gust, chronological after.
  initialId?: string | null;
  // A deep link is always chronological, exactly like web's isPersonalized.
  personalized: boolean;
  take?: number;
}

// The reel always opts out of moderated gusts (web sends excludeModerated=1).
export function buildGustsPath(query: GustsQuery): string {
  const params: string[] = [];
  if (query.cursor) {
    params.push(`cursor=${encodeURIComponent(query.cursor)}`);
  } else if (query.initialId) {
    params.push(`initialId=${encodeURIComponent(query.initialId)}`);
  }
  if (query.following && !query.initialId) {
    params.push("mode=following");
  } else if (query.personalized && !query.initialId) {
    params.push("mode=personalized");
  }
  params.push("excludeModerated=1");
  if (query.take && query.take > 0) {
    params.push(`take=${Math.min(Math.trunc(query.take), 20)}`);
  }
  return `/api/gusts?${params.join("&")}`;
}

function request(
  path: string,
  options: ApiCallOptions & {
    body?: unknown;
    method?: string;
    signal?: AbortSignal;
  }
): Promise<Response> {
  const baseFetch = options.baseFetch ?? fetch;
  const headers = withAuthHeaders({}, options.cookie);
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  const init = {
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    headers,
    signal: options.signal,
    method: options.method ?? "GET",
  } satisfies RequestInit;
  return (options.method ?? "GET").toUpperCase() === "GET"
    ? getWithTimeout(
        `${options.apiBase}${appendNetworkQuery(path, options.network)}`,
        init,
        {
          baseFetch,
          timeoutMs: options.timeoutMs,
        }
      )
    : baseFetch(
        `${options.apiBase}${appendNetworkQuery(path, options.network)}`,
        init
      );
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

function ensureOk(response: Response, what: string): void {
  if (!response.ok) {
    throw new FeedApiError(
      `${what} failed (${response.status})`,
      response.status
    );
  }
}

export async function fetchGustsPage(
  query: GustsQuery,
  options: ApiCallOptions
): Promise<PostsPage> {
  const response = await request(buildGustsPath(query), options);
  ensureOk(response, "Gusts request");
  const page = ((await readJson(response)) ?? {}) as {
    mode?: unknown;
    nextCursor?: unknown;
    posts?: unknown;
  };
  if (query.following && !query.initialId && page.mode !== "following") {
    throw new FeedApiError(
      "Following Gusts requires the updated web service.",
      409
    );
  }
  return {
    nextCursor: typeof page.nextCursor === "string" ? page.nextCursor : null,
    posts: Array.isArray(page.posts)
      ? normalizePostsData(
          (page.posts as FeedPost[]).filter(
            (post) => post && typeof post.id === "string"
          )
        )
      : [],
  };
}

// A reel item needs a playable video and must not be moderated or hidden
// (web's client-side filter over the pages).
export function isPlayableGust(post: FeedPost): boolean {
  if (post.moderated) {
    return false;
  }
  return (post.attachments ?? []).some((media) => media?.type === "VIDEO");
}

export function gustVideo(post: FeedPost) {
  return (post.attachments ?? []).find((media) => media?.type === "VIDEO");
}

// Flattens pages into the reel. Dedupes by id, which web misses: the
// deep-link branch never excludes the lead gust from later cursor pages, so
// an older deep-linked gust would otherwise play twice.
export function mergeGustPages(
  pages: readonly PostsPage[],
  hiddenIds: ReadonlySet<string> = new Set()
): FeedPost[] {
  const seen = new Set<string>();
  const merged: FeedPost[] = [];
  for (const page of pages) {
    for (const post of page.posts) {
      if (seen.has(post.id) || hiddenIds.has(post.id)) {
        continue;
      }
      seen.add(post.id);
      if (isPlayableGust(post)) {
        merged.push(post);
      }
    }
  }
  return merged;
}

// History row for the signed-in viewer (web posts on every active change).
export async function markPostVisited(
  postId: string,
  options: ApiCallOptions
): Promise<void> {
  const response = await request("/api/posts/visit", {
    ...options,
    body: { postId },
    method: "POST",
  });
  ensureOk(response, "Visit");
}

export interface FollowerInfo {
  followers: number;
  isFollowedByUser: boolean;
}

export async function setFollowing(
  userId: string,
  follow: boolean,
  options: ApiCallOptions
): Promise<FollowerInfo> {
  const response = await request(
    `/api/users/${encodeURIComponent(userId)}/followers`,
    { ...options, method: follow ? "POST" : "DELETE" }
  );
  ensureOk(response, "Follow");
  const payload = ((await readJson(response)) ?? {}) as {
    followers?: unknown;
    isFollowedByUser?: unknown;
  };
  return {
    followers: typeof payload.followers === "number" ? payload.followers : 0,
    isFollowedByUser:
      typeof payload.isFollowedByUser === "boolean"
        ? payload.isFollowedByUser
        : follow,
  };
}

// Durable "Not interested": the personalized pool excludes the post across
// reloads, and undo (hidden=false) makes it eligible again.
export async function setNotInterested(
  postId: string,
  hidden: boolean,
  options: ApiCallOptions
): Promise<void> {
  const response = await request("/api/recommendations/not-interested", {
    ...options,
    body: { postId },
    method: hidden ? "POST" : "DELETE",
  });
  ensureOk(response, "Not interested");
}

export type RecommendationEventType =
  | "BUFFER"
  | "PLAYBACK_ERROR"
  | "PLAYBACK_STARTUP"
  | "SKIP"
  | "DWELL"
  | "IMPRESSION"
  | "VIEW_COMPLETE"
  | "VIEW_START";

export interface RecommendationEvent {
  eventId?: string;
  requestId?: string;
  durationMs?: number;
  eventType: RecommendationEventType;
  postId: string;
}

export async function submitRecommendationEvents(
  events: readonly RecommendationEvent[],
  options: ApiCallOptions & { viewerId: string }
): Promise<void> {
  if (!events.length || !options.viewerId) {
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? 10_000
  );
  try {
    const response = await request("/api/recommendations/events", {
      ...options,
      body: { events, viewerId: options.viewerId },
      method: "POST",
      signal: controller.signal,
    });
    ensureOk(response, "Recommendation events");
    const body = await readJson(response);
    if (
      !body ||
      typeof body !== "object" ||
      !("accepted" in body) ||
      typeof body.accepted !== "number" ||
      !Number.isInteger(body.accepted) ||
      body.accepted < 0 ||
      body.accepted > events.length
    ) {
      throw new Error("Unconfirmed recommendation batch");
    }
  } finally {
    clearTimeout(timer);
  }
}

// The shareable gust URL: web's getPostPath sends gusts to /gusts?id=<full>.
export function gustShareUrl(origin: string, postId: string): string {
  return `${origin.replace(/\/+$/, "")}/gusts?id=${encodeURIComponent(postId)}`;
}

export { mediaVideoUrl as gustVideoUrl } from "@/features/feed/lib/media-url";
