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

export interface LemmyPages {
  page: number;
  // Page one has no cursor. Index zero is the cursor for page two.
  cursors: string[];
}

export const firstLemmyPage: LemmyPages = { page: 1, cursors: [] };

export function knownLemmyCursors(
  { page, cursors }: LemmyPages,
  next: string | null
) {
  if (next && cursors[page - 1] === next) {
    return cursors;
  }
  // A changed or missing next cursor invalidates the later pages of this sort.
  const history = cursors.slice(0, page - 1);
  if (next && !history.includes(next)) {
    history.push(next);
  }
  return history;
}
