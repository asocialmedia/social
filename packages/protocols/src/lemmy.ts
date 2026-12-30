import { isPrivateOrReservedHost } from "./public-host";

export type LemmySort = "active" | "hot" | "new" | "top";

export interface LemmyCommunity {
  id: string;
  ref: string;
  title: string;
  handle: string;
  description: string;
  category: string;
  icon: string | null;
  banner: string | null;
  subscribers: number;
  posts: number;
  activeMonthly: number;
  nsfw: boolean;
}

export interface LemmyBookmark {
  id: string;
  post: LemmyPost | null;
  matureCommunity: boolean;
}

export interface LemmyBookmarkPage {
  items: LemmyBookmark[];
  nextCursor: string | null;
}

export interface LemmyPost {
  bookmarkId?: string | null;
  id: string;
  ref: string;
  title: string;
  author: string;
  authorId?: string;
  body: string;
  published: string;
  url: string | null;
  image: string | null;
  linkTitle: string | null;
  linkDescription: string | null;
  score: number;
  comments: number;
  nsfw: boolean;
}

export interface LemmyComment {
  id: string;
  author: string;
  authorId?: string;
  body: string;
  published: string;
  score: number;
  depth: number;
}

export interface LemmyDirectory {
  communities: LemmyCommunity[];
  partial: boolean;
}

export interface LemmyFeed {
  community: LemmyCommunity;
  posts: LemmyPost[];
  nextCursor: string | null;
}

export interface LemmyDiscussion {
  community: LemmyCommunity;
  post: LemmyPost;
  comments: LemmyComment[];
  partial: boolean;
}

export interface LemmySpan {
  text: string;
  style?: "bold" | "italic" | "code" | "quote" | "heading";
  href?: string;
}

export function lemmyLink(raw: string): string | null {
  if (raw.length > 2048 || !/^https:\/\//iu.test(raw) || /[\s\\]/u.test(raw)) {
    return null;
  }
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/\.$/u, "");
    if (
      url.username ||
      url.password ||
      url.port ||
      !host.includes(".") ||
      isPrivateOrReservedHost(host) ||
      url.href.length > 2048
    ) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

// Return text runs only. Inline images become inert alt text, and HTML never
// enters a DOM parser or a WebView. Cap both the input and the render tree.
export function lemmyMarkdown(text: string): LemmySpan[] {
  const source = text.slice(0, 16_384).replaceAll(/\r\n?/gu, "\n");
  const spans: LemmySpan[] = [];
  const tokens =
    /^(?:#{1,6} |> )[^\n]+|!?\[[^\]\n]{1,256}\]\([^\s)]{1,2048}\)|\*\*[^*\n]{1,512}\*\*|\*[^*\n]{1,512}\*|`[^`\n]{1,512}`/gmu;
  let offset = 0;
  for (const match of source.matchAll(tokens)) {
    if (spans.length >= 254) {
      break;
    }
    if (match.index > offset) {
      spans.push({ text: source.slice(offset, match.index) });
    }
    const [token] = match;
    offset = match.index + token.length;
    if (token.startsWith("[") || token.startsWith("!")) {
      const boundary = token.indexOf("](");
      const label = token.slice(token.indexOf("[") + 1, boundary);
      const href =
        token.startsWith("[") && lemmyLink(token.slice(boundary + 2, -1));
      spans.push(href ? { text: label, href } : { text: label });
    } else if (token.startsWith("#") || token.startsWith(">")) {
      spans.push({
        text: token.slice(token.indexOf(" ") + 1),
        style: token.startsWith("#") ? "heading" : "quote",
      });
    } else if (token.startsWith("**")) {
      spans.push({ text: token.slice(2, -2), style: "bold" });
    } else {
      spans.push({
        text: token.slice(1, -1),
        style: token.startsWith("*") ? "italic" : "code",
      });
    }
  }
  if (offset < source.length) {
    spans.push({ text: source.slice(offset) });
  }
  return spans;
}

export function filterLemmyDirectory(
  communities: LemmyCommunity[],
  category: string,
  search: string
) {
  const term = search.trim().toLowerCase();
  return communities.filter(
    (item) =>
      (category === "all" || category === item.category) &&
      (!term ||
        item.title.toLowerCase().includes(term) ||
        item.handle.toLowerCase().includes(term) ||
        item.description.toLowerCase().includes(term))
  );
}

export function lemmyPath(kind: "community" | "post", ref: string) {
  return `/communities/lemmy?${new URLSearchParams({ [kind]: ref })}`;
}

export function lemmyTarget(params: Pick<URLSearchParams, "getAll" | "has">) {
  const kind = params.has("community") ? "community" : "post";
  const refs = params.getAll(kind);
  const [ref] = refs;
  if (
    (kind === "community" && params.has("post")) ||
    refs.length !== 1 ||
    !ref ||
    !/^[\w-]{1,2048}$/u.test(ref)
  ) {
    return null;
  }
  return { kind, ref } as const;
}
