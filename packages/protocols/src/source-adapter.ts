import type { ExternalPage, ExternalPost } from "./contracts";
import { mastodonAttachmentPath } from "./mastodon";

export interface SourceReadContext {
  signal: AbortSignal;
  requestId?: string;
}

// Discovery and lookup return the source's validated records. Only card() crosses
// into a presentation model. Resolve all writes from a server-verified user ID.
export interface SourceAdapter<
  Item,
  Query,
  Card = Item,
  OAuthInput = never,
  WriteInput = never,
  WriteResult = void,
> {
  readonly source: string;
  readonly capabilities: Readonly<{
    discovery: true;
    lookup: true;
    thread: boolean;
    mediaProxy: boolean;
    oauth: boolean;
    write: boolean;
  }>;
  discover: (
    query: Query,
    context: SourceReadContext
  ) => Promise<ExternalPage<Item>>;
  lookup: (id: string, context: SourceReadContext) => Promise<Item | null>;
  card: (item: Item) => Card;
  thread?: (
    id: string,
    context: SourceReadContext,
    depth?: number
  ) => Promise<{ post: Item | null; replies: Item[]; partial?: boolean }>;
  mediaProxy?: (item: Item, index: number) => string | null;
  oauth?: (
    userId: string,
    input: OAuthInput,
    signal: AbortSignal
  ) => Promise<{ url: string }>;
  write?: (
    userId: string,
    input: WriteInput,
    signal: AbortSignal
  ) => Promise<WriteResult>;
}

// Derive optional capabilities from installed operations so read-only sources
// cannot accidentally advertise an authenticated action.
export function defineSourceAdapter<
  const Adapter extends Omit<
    SourceAdapter<unknown, never, unknown, never, never, unknown>,
    "capabilities" | "card" | "mediaProxy"
  > &
    Pick<SourceAdapter<never, never, unknown>, "card" | "mediaProxy">,
>(adapter: Adapter) {
  return {
    ...adapter,
    capabilities: Object.freeze({
      discovery: true,
      lookup: true,
      thread: typeof adapter.thread === "function",
      mediaProxy: typeof adapter.mediaProxy === "function",
      oauth: typeof adapter.oauth === "function",
      write: typeof adapter.write === "function",
    }),
  };
}

export function externalCard(
  source: ExternalPost["source"],
  post: ExternalPost
) {
  if (post.source !== source || post.author.source !== source) {
    throw new TypeError("Mismatched external source");
  }
  return post;
}

// Return only same-origin application paths. The download handlers recheck
// visibility and media safety before serving the selected attachment.
export function externalMediaProxy(post: ExternalPost, index: number) {
  if (
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index > 3 ||
    !post.media[index]
  ) {
    return null;
  }
  if (post.source === "mastodon") {
    const expected = mastodonAttachmentPath(post.id, post.revision, index);
    return post.media[index].url === expected ? expected : null;
  }
  return `/api/media/download/bluesky?${new URLSearchParams({
    uri: post.id,
    index: String(index),
  })}`;
}

interface HackerNewsRecord {
  by: string;
  id: number;
  score: number;
  time: number;
  title: string;
  url?: string | null;
}

// The native parser calls the source's descendants count "comments".
export function hackerNewsCard(
  story: HackerNewsRecord & ({ descendants: number } | { comments: number })
) {
  const discussion = `https://news.ycombinator.com/item?id=${story.id}`;
  let url = discussion;
  if (story.url && /^https?:\/\//i.test(story.url)) {
    try {
      const parsed = new URL(story.url);
      if (!parsed.username && !parsed.password) {
        ({ url } = story);
      }
    } catch {
      // Malformed outbound links still have a valid discussion.
    }
  }
  return {
    author: story.by,
    comments: "descendants" in story ? story.descendants : story.comments,
    discussion,
    hnId: story.id,
    key: String(story.id),
    points: story.score,
    published: story.time * 1000,
    source: "hackernews" as const,
    summary: "",
    tags: [],
    title: story.title,
    url,
  };
}
