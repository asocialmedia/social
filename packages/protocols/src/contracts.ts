export * from "./semantic-index";
export {
  blueskyThread,
  blueskyThreadSummary,
  blueskyDeliveryMessage,
  type BlueskyDelivery,
  type BlueskyPart,
} from "./bluesky/thread";
export {
  defineSourceAdapter,
  externalCard,
  externalMediaProxy,
  hackerNewsCard,
} from "./source-adapter";
export type { SourceAdapter, SourceReadContext } from "./source-adapter";
export {
  externalObjectIdentity,
  mastodonPeerKey,
  mastodonPeerLimit,
  mastodonSubjectKey,
  mastodonSubjectLimit,
  readMastodonPeers,
  readMastodonSubjectPeers,
} from "./mastodon";
export { mastodonMark, mastodonWhiteMark } from "./mastodon-mark";
export { isPrivateOrReservedHost } from "./public-host";
export {
  createExternalTopicMatcher,
  discoveryLinkText,
  externalPostTopics,
  externalTopicMatch,
  externalRegionalRelevance,
  externalAiDeclaration,
  externalAiBadge,
  aiBadgeInfo,
  type ExternalAiSource,
  parentPreviewAiBadge,
  restoreExternalAiBadges,
  mergeTopicWeights,
} from "./post-metadata";

export interface ExternalAuthor {
  id: string;
  source: "bluesky" | "mastodon";
  handle: string;
  displayName: string;
  url: string;
  avatarUrl?: string;
  bannerUrl?: string;
  createdAt?: string;
  description?: string;
  labels: string[];
  labelSources?: { did: string; value: string }[];
  upstreamCounts: { followers?: number; following?: number; posts?: number };
}

export interface TextSegment {
  text: string;
  href?: string;
  links?: { start: number; end: number; href: string }[];
}

// Older mixed readers consume one plain segment. New readers expand the
// verified link ranges without changing the text or guessing an AT identity.
export function expandMastodonLinks(segments: TextSegment[]): TextSegment[] {
  const [source] = segments;
  if (!source?.links?.length) {
    return segments;
  }
  const parts: TextSegment[] = [];
  let cursor = 0;
  for (const link of source.links) {
    if (
      link.start < cursor ||
      link.end > source.text.length ||
      link.end <= link.start
    ) {
      return [{ text: source.text }];
    }
    if (link.start > cursor) {
      parts.push({ text: source.text.slice(cursor, link.start) });
    }
    parts.push({
      text: source.text.slice(link.start, link.end),
      href: link.href,
    });
    cursor = link.end;
  }
  if (cursor < source.text.length) {
    parts.push({ text: source.text.slice(cursor) });
  }
  return parts;
}

export interface ExternalMedia {
  type: "image" | "video";
  url: string;
  thumbnailUrl?: string;
  alt: string;
  width?: number;
  height?: number;
}

export interface RecommendationSource {
  action?: "like" | "repost";
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface ExternalPost {
  quotedUri?: string;
  warning?: { sensitive: boolean; hasText: boolean };
  boostedBy?: {
    id: string;
    handle: string;
    statusId: string;
    createdAt: string;
  };
  visibility?: "public";
  reading?: import("zod").infer<typeof import("./mastodon").mastodonReading>;
  capabilities?: {
    upstreamWrite: false;
    localDiscussion: true;
    localBookmark: true;
  };
  discoveryContext?: { interests: string[]; level: number };
  recommendationSources?: RecommendationSource[];
  networkRecommendationToken?: string;
  asm?: {
    amplified: boolean;
    bookmarked: boolean;
    amplifications: number;
    comments: number;
    responses?: number;
  };
  id: string;
  revision: string;
  source: "bluesky" | "mastodon";
  url: string;
  author: ExternalAuthor;
  text: string;
  segments: TextSegment[];
  createdAt: string;
  indexedAt: string;
  // Unix milliseconds at upstream read, preserved across inventory and cache hits.
  countersObservedAt?: number;
  languages: string[];
  labels: string[];
  labelSources?: { did: string; value: string }[];
  selfLabels?: string[];
  aiGenerated?: true;
  tags?: string[];
  facets?: { tags: string[]; links: string[]; mentions: string[] };
  media: ExternalMedia[];
  replyTo?: string;
  replyRoot?: string;
  quote?: ExternalPost;
  unavailableQuote?: boolean;
  externalLink?: {
    url: string;
    title: string;
    description: string;
    thumbnailUrl?: string;
  };
  upstreamCounts: {
    likes: number;
    replies: number;
    reposts: number;
    quotes: number;
  };
}

export interface ExternalThread {
  post: ExternalPost | null;
  replies: ExternalPost[];
}

export interface ExternalPage<T> {
  items: T[];
  cursor: string | null;
}

export interface ProtocolCapabilities {
  source: "bluesky";
  profileTabs: readonly ("posts" | "replies" | "media")[];
  publicProfiles: boolean;
  publicFeeds: boolean;
  liveEvents: boolean;
  authenticatedWrites: boolean;
}

export type ProtocolErrorCode =
  | "invalid_input"
  | "unavailable"
  | "restricted"
  | "rate_limited"
  | "invalid_response"
  | "capacity"
  | "cancelled";

export class ProtocolError extends Error {
  readonly code: ProtocolErrorCode;
  readonly retryAfterSeconds?: number;
  constructor(
    code: ProtocolErrorCode,
    message: string,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "ProtocolError";
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface ProtocolDiagnostic {
  resource?: string;
  status?: number;
  operation: string;
  outcome: "success" | "error" | "cache_hit";
  durationMs: number;
  code?: ProtocolErrorCode;
}

export type ProtocolObserver = (diagnostic: ProtocolDiagnostic) => void;
export * from "./lemmy";
export * from "./lemmy-display";
