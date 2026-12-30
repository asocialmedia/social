// Feed API layer: cursor feeds, votes, bookmark, comments, responses, view
// batching and share stats. Every call rides the API base (getApiBaseUrl:
// dev server in dev, prod in release) with the stored session cookie
// (authClient.getCookie). Pure and injectable for testing: cookie, apiBase
// and baseFetch come from the caller, mirroring profile-data.ts.

import { isFeedPromotion } from "@asm/protocols/discovery";
import type { ExternalComment } from "@asm/protocols/discovery";

import type { NetworkRequestContext } from "@/features/network/lib/network-query";
import { appendNetworkQuery } from "@/features/network/lib/network-query";
import { withAuthHeaders } from "@/lib/network/auth-headers";
import { getWithTimeout } from "@/lib/network/http-get";

import type { FeedPost, PostsPage } from "./feed-types";
import { mediaCaptionsPath, mediaWavePeaksPath } from "./media-url";
import { parseWavePeaks } from "./waveform";
import type { WavePeaks } from "./waveform";

export interface ApiCallOptions {
  archive?: boolean;
  network?: NetworkRequestContext;
  refreshHead?: boolean;
  apiBase: string;
  baseFetch?: typeof fetch;
  cookie?: string;
  timeoutMs?: number;
}

export class FeedApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "FeedApiError";
    this.status = status;
  }
}

function callFeedApi(
  path: string,
  options: ApiCallOptions & {
    body?: string;
    method?: string;
    signal?: AbortSignal;
  }
): Promise<Response> {
  const baseFetch = options.baseFetch ?? fetch;
  const headers = withAuthHeaders({}, options.cookie);
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  const request = {
    body: options.body,
    headers,
    method: options.method ?? "GET",
    ...(options.signal ? { signal: options.signal } : {}),
  } satisfies RequestInit;
  return (options.method ?? "GET").toUpperCase() === "GET"
    ? getWithTimeout(
        `${options.apiBase}${appendNetworkQuery(path, options.network)}`,
        request,
        {
          baseFetch,
          readBody: true,
          timeoutMs: options.timeoutMs,
        }
      )
    : baseFetch(
        `${options.apiBase}${appendNetworkQuery(path, options.network)}`,
        request
      );
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

export type FeedVariant = "following" | "latest" | "personalized" | "trending";

const FEED_ENDPOINTS: Record<FeedVariant, string> = {
  following: "/api/posts/following",
  latest: "/api/posts/latest",
  personalized: "/api/posts/for-you",
  trending: "/api/posts/trending",
};

function parsePostsPage(payload: unknown): PostsPage {
  const page = (payload ?? {}) as {
    nextCursor?: unknown;
    posts?: unknown;
  };
  return {
    nextCursor: typeof page.nextCursor === "string" ? page.nextCursor : null,
    posts: Array.isArray(page.posts)
      ? (page.posts as FeedPost[]).filter(
          (post) => post && typeof post.id === "string"
        )
      : [],
  };
}

// One cursor page of a feed variant.
// A filtered page can advance the cursor without adding a single visible row.
// FlashList may never fire onEndReached again at the same content height.
export async function fetchFeedPage(
  variant: FeedVariant,
  cursor: string | null,
  options: ApiCallOptions
): Promise<PostsPage> {
  const startedAt = Date.now();
  const visited = new Set<string>();
  let next = cursor;
  for (let attempt = 0; ; attempt += 1) {
    if (next) {
      visited.add(next);
    }
    // oxlint-disable-next-line no-await-in-loop -- each cursor comes from the previous response
    const page = await fetchSinglePage(variant, next, options);
    if (!page.nextCursor || visited.has(page.nextCursor)) {
      return { ...page, nextCursor: null };
    }
    if (page.posts.length || attempt === 2 || Date.now() - startedAt >= 4000) {
      return page;
    }
    next = page.nextCursor;
  }
}

async function fetchSinglePage(
  variant: FeedVariant,
  cursor: string | null,
  options: ApiCallOptions
): Promise<PostsPage> {
  const endpoint = FEED_ENDPOINTS[variant];
  let path = endpoint;
  if (cursor) {
    path = `${endpoint}?cursor=${encodeURIComponent(cursor)}`;
  } else if (variant === "latest" && options.network && options.refreshHead) {
    path = `${endpoint}?refresh=1`;
  }
  // Scoped reads select the ranked endpoint before the archive flag is evaluated.
  const archive = variant === "latest" && options.archive;
  if (archive) {
    const query = new URLSearchParams({ archive: "1" });
    if (cursor) {
      query.set("cursor", cursor);
    }
    path = `${endpoint}?${query.toString()}`;
  }
  const response = await callFeedApi(
    path,
    archive ? { ...options, network: undefined } : options
  );
  if (!response.ok) {
    throw new FeedApiError(
      `Feed request failed (${response.status})`,
      response.status
    );
  }
  const page = parsePostsPage(await readJson(response));
  return {
    ...page,
    posts: page.posts.filter((post) => !isFeedPromotion(post)),
  };
}

// Head page only, for the new-content probe (never touches list state).
export async function fetchFeedHead(
  variant: FeedVariant,
  options: ApiCallOptions
): Promise<FeedPost[]> {
  const page = await fetchFeedPage(variant, null, {
    ...options,
    refreshHead: true,
  });
  return page.posts;
}

// The id of the newest post in a feed variant, or null when the viewer can see
// nothing yet - one row, not a page.
//
// This is the cheap first tier of the new-content probe. The probe used to pull
// a whole head page (twenty viewer-resolved posts, their vote and bookmark
// joins, and a Redis view-count read for all twenty) every 45 seconds, only to
// compare the first id against what was already on screen. The same question
// answers itself from one row, and the full page is only worth fetching once
// that row says something arrived.
//
// Only the variants that BOTH honour `take` AND sort newest-first can be asked
// for a single row; the rest fall back to the page, which is the behaviour this
// replaces. `feedHeadIdIsChangeSignal` is the test, and the probe must honour
// it: in a ranked feed the newest row is not the row a new post arrives in, so
// "same top id" does not mean "nothing new".
export async function fetchFeedHeadId(
  variant: FeedVariant,
  options: ApiCallOptions
): Promise<string | null> {
  const endpoint = FEED_ENDPOINTS[variant];
  const path = feedHeadIdIsChangeSignal(variant)
    ? `${endpoint}?take=1${options.network ? "&refresh=1" : ""}`
    : endpoint;
  const response = await callFeedApi(path, options);
  if (!response.ok) {
    throw new FeedApiError(
      `Feed request failed (${response.status})`,
      response.status
    );
  }
  const page = parsePostsPage(await readJson(response));
  if (page.posts.length === 0 && page.nextCursor) {
    // A filtered newest row says nothing about the first visible post.
    const visible = await fetchSinglePage(variant, page.nextCursor, options);
    return visible.posts[0]?.id ?? null;
  }
  return page.posts[0]?.id ?? null;
}

// Routes that accept ?take= and can therefore answer with a single row. Checked
// against the web app's feed routes, which own the query.
const HEAD_ID_VARIANTS: ReadonlySet<FeedVariant> = new Set<FeedVariant>([
  "latest",
]);

// Feeds ordered by score rather than by recency. A post published a second ago
// lands wherever its score puts it, so the top row can sit unchanged while
// something new appears eight rows down. Both halves of the one-row probe - "is
// the newest id one I have not seen?" and "stop at the first id I know" - are
// only true of a recency-ordered feed.
const RANKED_VARIANTS: ReadonlySet<FeedVariant> = new Set<FeedVariant>([
  "personalized",
  "trending",
]);

// True when the top row of this feed reliably changes the moment a post arrives.
export function feedHeadIdIsChangeSignal(variant: FeedVariant): boolean {
  return HEAD_ID_VARIANTS.has(variant);
}

// True when the head page is ordered by score, so it must be diffed as a set.
export function isRankedFeed(variant: FeedVariant): boolean {
  return RANKED_VARIANTS.has(variant);
}

export interface VoteInfo {
  aura: number;
  userVote: number;
}

function parseVoteInfo(payload: unknown): VoteInfo | null {
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  const data = payload as { aura?: unknown; userVote?: unknown };
  if (typeof data.aura !== "number" || typeof data.userVote !== "number") {
    return null;
  }
  return { aura: data.aura, userVote: data.userVote };
}

// Posts vote on /api/posts/:id/votes; eddies share the flow against
// /api/comments/:id/vote, exactly like web's AuraVoteButton with commentId.
function voteEndpoint(postId: string, commentId?: string): string {
  if (commentId) {
    return `/api/comments/${encodeURIComponent(commentId)}/vote${postId.includes("://") ? "?external=1" : ""}${postId.startsWith("world:") ? "?world=1" : ""}`;
  }
  return `/api/posts/${encodeURIComponent(postId)}/votes`;
}

export async function fetchVoteInfo(
  postId: string,
  options: ApiCallOptions,
  commentId?: string
): Promise<VoteInfo | null> {
  const response = await callFeedApi(voteEndpoint(postId, commentId), options);
  if (!response.ok) {
    return null;
  }
  return parseVoteInfo(await readJson(response));
}

// Casts (or via value 0, clears) a vote. Toggle-off uses DELETE like web.
export async function submitVote(
  postId: string,
  value: 1 | -1 | 0,
  isToggleOff: boolean,
  options: ApiCallOptions,
  commentId?: string
): Promise<VoteInfo> {
  const response = await callFeedApi(voteEndpoint(postId, commentId), {
    ...options,
    body: isToggleOff ? undefined : JSON.stringify({ value }),
    method: isToggleOff ? "DELETE" : "POST",
  });
  if (!response.ok) {
    throw new FeedApiError(
      `Vote request failed (${response.status})`,
      response.status
    );
  }
  const info = parseVoteInfo(await readJson(response));
  if (!info) {
    throw new FeedApiError("Vote response was not usable", response.status);
  }
  return info;
}

export async function fetchBookmarkInfo(
  postId: string,
  options: ApiCallOptions
): Promise<boolean | null> {
  const response = await callFeedApi(
    `/api/posts/${encodeURIComponent(postId)}/bookmark`,
    options
  );
  if (!response.ok) {
    return null;
  }
  const payload = (await readJson(response)) as {
    isBookmarkedByUser?: unknown;
  } | null;
  return typeof payload?.isBookmarkedByUser === "boolean"
    ? payload.isBookmarkedByUser
    : null;
}

// Saves (true) or removes (false) a bookmark. Idempotent server-side.
export async function submitBookmark(
  postId: string,
  save: boolean,
  options: ApiCallOptions
): Promise<void> {
  const response = await callFeedApi(
    `/api/posts/${encodeURIComponent(postId)}/bookmark`,
    { ...options, method: save ? "POST" : "DELETE" }
  );
  if (!response.ok) {
    throw new FeedApiError(
      `Bookmark request failed (${response.status})`,
      response.status
    );
  }
}

export interface FeedComment {
  source?: ExternalComment["source"];
  accountDeleted?: boolean;
  _count?: { votes?: number };
  attachments?: {
    id: string;
    mimeType?: string | null;
    status?: string;
    type?: string | null;
  }[];
  aura?: number | null;
  content?: string | null;
  createdAt: string;
  deleted?: boolean | null;
  id: string;
  parentId?: string | null;
  postId?: string;
  replies?: FeedComment[];
  rootId?: string | null;
  user?: {
    avatarUrl: string | null;
    badge?: string | null;
    badges?: string[] | null;
    communityMemberships?: { role: string }[] | null;
    displayName?: string | null;
    id: string;
    username?: string | null;
  } | null;
  userVote?: number;
  votes?: { userId: string; value: number }[];
}

export interface CommentsPage {
  comments: FeedComment[];
  previousCursor: string | null;
}

function parseCommentsPage(payload: unknown): CommentsPage {
  const page = (payload ?? {}) as {
    comments?: unknown;
    previousCursor?: unknown;
  };
  return {
    comments: Array.isArray(page.comments)
      ? (page.comments as FeedComment[]).filter(
          (comment) => comment && typeof comment.id === "string"
        )
      : [],
    previousCursor:
      typeof page.previousCursor === "string" ? page.previousCursor : null,
  };
}

export async function fetchCommentsPage(
  postId: string,
  cursor: string | null,
  options: ApiCallOptions
): Promise<CommentsPage> {
  const isExternal = postId.includes("://") || /^(?:at|https)%3A/u.test(postId);
  if (isExternal) {
    const rawUri = /^(?:at|https)%3A/u.test(postId)
      ? decodeURIComponent(postId)
      : postId;
    let parsedCursor: { createdAt: string; id: string } | undefined;
    if (cursor) {
      try {
        parsedCursor = JSON.parse(cursor) as { createdAt: string; id: string };
      } catch {
        // Ignore unparseable cursor
      }
    }
    const { readExternalDiscussion } = await import("./external-interactions");
    const data = await readExternalDiscussion(rawUri, parsedCursor);
    const comments: FeedComment[] = (data.comments.items ?? []).map(
      (comment) => ({
        content: comment.content,
        createdAt: comment.createdAt,
        deleted: comment.deleted,
        id: comment.id,
        parentId: comment.parentId ?? null,
        postId: rawUri,
        user: {
          avatarUrl: comment.user?.avatarUrl ?? null,
          displayName: comment.user.displayName,
          id: comment.user.id,
          username: comment.user.username,
        },
      })
    );
    return {
      comments,
      previousCursor: data.comments.cursor
        ? JSON.stringify(data.comments.cursor)
        : null,
    };
  }

  const base = `/api/posts/${encodeURIComponent(postId)}/comments`;
  const path = cursor ? `${base}?cursor=${encodeURIComponent(cursor)}` : base;
  const response = await callFeedApi(path, options);
  if (!response.ok) {
    throw new FeedApiError(
      `Comments request failed (${response.status})`,
      response.status
    );
  }
  return parseCommentsPage(await readJson(response));
}

export async function createComment(
  postId: string,
  content: string,
  options: ApiCallOptions,
  parentId?: string
): Promise<void> {
  const isExternal = postId.includes("://") || /^(?:at|https)%3A/u.test(postId);
  if (isExternal) {
    const rawUri = /^(?:at|https)%3A/u.test(postId)
      ? decodeURIComponent(postId)
      : postId;
    const { mutateExternal } = await import("./external-interactions");
    await mutateExternal({
      action: "comment",
      content,
      requestId: crypto.randomUUID(),
      ...(parentId && rawUri.startsWith("https://") ? { parentId } : {}),
      uri: rawUri,
    });
    return;
  }
  const response = await callFeedApi(
    `/api/posts/${encodeURIComponent(postId)}/comments`,
    {
      ...options,
      body: JSON.stringify(parentId ? { content, parentId } : { content }),
      method: "POST",
    }
  );
  if (!response.ok) {
    throw new FeedApiError(
      `Comment request failed (${response.status})`,
      response.status
    );
  }
}

// Batched view increments (800ms debounce lives in the caller, like web).
export async function submitViewBatch(
  postIds: string[],
  options: ApiCallOptions & { viewerId: string }
): Promise<Record<string, number | null>> {
  if (!options.viewerId || postIds.length === 0) {
    return {};
  }
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? 10_000
  );
  try {
    const response = await callFeedApi("/api/views/batch", {
      signal: controller.signal,
      ...options,
      body: JSON.stringify({
        client: "native",
        postIds,
        viewerId: options.viewerId,
      }),
      method: "POST",
    });
    if (!response.ok) {
      throw new FeedApiError(
        `View batch failed (${response.status})`,
        response.status
      );
    }
    const payload = (await readJson(response)) as {
      results?: unknown;
      unavailableIds?: unknown;
    } | null;
    const results = payload?.results;
    if (
      typeof results !== "object" ||
      results === null ||
      Array.isArray(results)
    ) {
      throw new Error("Invalid view acknowledgement");
    }
    const acknowledgements: Record<string, number | null> = Object.create(null);
    const unavailable = new Set(
      Array.isArray(payload?.unavailableIds) ? payload.unavailableIds : []
    );
    for (const id of postIds) {
      const count: unknown = Object.hasOwn(results, id)
        ? Reflect.get(results, id)
        : undefined;
      if (
        typeof count === "number" &&
        Number.isSafeInteger(count) &&
        count >= 0
      ) {
        acknowledgements[id] = count;
      } else if (unavailable.has(id)) {
        // Only the server can declare an observation terminal without a count.
        acknowledgements[id] = null;
      }
    }
    return acknowledgements;
  } finally {
    clearTimeout(timer);
  }
}

export interface ShareStats {
  clicks: number;
  platform: string;
  shares: number;
}

export async function fetchShareStats(
  postId: string,
  options: ApiCallOptions
): Promise<ShareStats[]> {
  const response = await callFeedApi(
    `/api/posts/${encodeURIComponent(postId)}/share/stats`,
    options
  );
  if (!response.ok) {
    return [];
  }
  const payload = (await readJson(response)) as unknown;
  const list = Array.isArray(payload) ? payload : [];
  return list
    .filter(
      (entry): entry is ShareStats =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as ShareStats).platform === "string"
    )
    .map((entry) => ({
      clicks: typeof entry.clicks === "number" ? entry.clicks : 0,
      platform: entry.platform,
      shares: typeof entry.shares === "number" ? entry.shares : 0,
    }));
}

export async function submitShare(
  postId: string,
  platform: string,
  options: ApiCallOptions
): Promise<void> {
  const response = await callFeedApi(
    `/api/posts/${encodeURIComponent(postId)}/share`,
    { ...options, body: JSON.stringify({ platform }), method: "POST" }
  );
  if (!response.ok) {
    throw new FeedApiError(
      `Share failed (${response.status})`,
      response.status
    );
  }
}

// Web's trackClick: counts the outbound open of a social share target.
export async function submitShareClick(
  postId: string,
  platform: string,
  options: ApiCallOptions
): Promise<void> {
  const response = await callFeedApi(
    `/api/posts/${encodeURIComponent(postId)}/share/click`,
    { ...options, body: JSON.stringify({ platform }), method: "POST" }
  );
  if (!response.ok) {
    throw new FeedApiError(
      `Share click failed (${response.status})`,
      response.status
    );
  }
}

// The audio row's waveform; null when the derivative is missing or bad.
export async function fetchWavePeaks(
  mediaId: string,
  options: ApiCallOptions
): Promise<WavePeaks | null> {
  const response = await callFeedApi(mediaWavePeaksPath(mediaId), options);
  if (!response.ok) {
    return null;
  }
  return parseWavePeaks(await readJson(response));
}

// A video's WebVTT captions; null when there is no track.
export async function fetchCaptionsVtt(
  mediaId: string,
  options: ApiCallOptions
): Promise<string | null> {
  const response = await callFeedApi(mediaCaptionsPath(mediaId), options);
  if (!response.ok) {
    return null;
  }
  const text = await response.text();
  return text || null;
}
