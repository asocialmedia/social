import type {
  LemmyCommentPreview,
  LemmyDirectory,
  LemmyDiscussion,
  LemmyFeed,
  LemmySort,
} from "@asm/protocols/contracts";

import { withAuthHeaders } from "@/lib/network/auth-headers";

export type LemmyRequest =
  | { kind: "directory" }
  | { kind: "feed"; community: string; sort: LemmySort; cursor?: string }
  | { kind: "discussion"; post: string }
  | { kind: "preview"; post: string };

export function lemmyPath(request: LemmyRequest) {
  const base = "/api/protocols/lemmy";
  if (request.kind === "directory") {
    return base;
  }
  if (request.kind === "preview") {
    return `${base}?${new URLSearchParams({ preview: request.post })}`;
  }
  const query = new URLSearchParams(
    request.kind === "discussion"
      ? { post: request.post }
      : { community: request.community, sort: request.sort }
  );
  if (request.kind === "feed" && request.cursor) {
    query.set("cursor", request.cursor);
  }
  return `${base}?${query}`;
}

export function lemmyImageSource(
  path: string | null,
  apiBase: string,
  cookie?: string
) {
  if (!path?.startsWith("/api/media/lemmy?")) {
    return null;
  }
  const uri = `${apiBase}${path}`;
  return cookie ? { headers: withAuthHeaders({}, cookie), uri } : { uri };
}

// The API enforces visibility. Fail closed locally while viewer settings load.
export function visibleLemmy(
  data: LemmyDirectory | LemmyFeed | LemmyDiscussion | LemmyCommentPreview,
  explicit: boolean
) {
  if ("postId" in data) {
    return explicit || !data.nsfw ? data : null;
  }
  if ("communities" in data) {
    return {
      ...data,
      communities: data.communities.filter((item) => explicit || !item.nsfw),
    };
  }
  if (!explicit && data.community.nsfw) {
    return null;
  }
  if ("posts" in data) {
    return {
      ...data,
      posts: data.posts.filter((item) => explicit || !item.nsfw),
    };
  }
  return explicit || !data.post.nsfw ? data : null;
}

interface LemmyPage {
  cursor?: string;
  ids: string[];
}

export const firstLemmyPage: { page: number; history: LemmyPage[] } = {
  page: 1,
  history: [{ ids: [] }],
};

// Keep only cursors and canonical IDs off screen. A back jump must never
// hide posts because they appeared on the current page or a later one.
export function resolveLemmyPage(
  { page, history }: typeof firstLemmyPage,
  { posts, nextCursor }: Pick<LemmyFeed, "posts" | "nextCursor">
) {
  const index = page - 1;
  const seen = new Set(history.slice(0, index).flatMap((entry) => entry.ids));
  const visible = posts.filter(({ id }) => {
    if (seen.has(id)) {
      return false;
    }
    seen.add(id);
    return true;
  });
  const known = [...history];
  known[index] = {
    cursor: history[index]?.cursor,
    ids: visible.map(({ id }) => id),
  };
  // A changed or missing cursor invalidates the later pages and their IDs.
  if (nextCursor !== known[page]?.cursor) {
    known.length = page;
    if (nextCursor && !known.some(({ cursor }) => cursor === nextCursor)) {
      known.push({ cursor: nextCursor, ids: [] });
    }
  }
  return { posts: visible, history: known };
}
