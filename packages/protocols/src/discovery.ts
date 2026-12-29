// Sequential retries share cancellation and never overlap attempts.
// oxlint-disable no-await-in-loop, promise/prefer-await-to-then
import { z } from "zod";

import { isAuthenticationNotice } from "./bluesky/auth-feeds";
import type { ExternalAuthor, ExternalPost } from "./contracts";
import {
  feedSourceStatusSchema,
  mixRankedNetworks,
  isFreshDiscoveryTimestamp,
} from "./feed-authority";
import { isFeedPromotion } from "./feed-promotion";
import {
  mastodonPostSchema,
  mastodonAuthorId,
  mastodonPostId,
} from "./mastodon";
import {
  abortable,
  canRetryRead,
  FeedReadError,
  readJsonBounded,
  retryAfterMs,
  waitForReadRetry,
} from "./transport";

export {
  mastodonPostSchema,
  mastodonInventoryKey,
  mastodonLink,
  mastodonAttachmentSource,
  mastodonAttachmentAllowed,
  mastodonAttachmentPath,
  mastodonImageSource,
  mastodonMediaHost,
  mastodonImagePath,
  mastodonMutationSchema,
  mastodonWriteSchema,
  mastodonWriteResult,
  mastodonActionOptions,
  type MastodonActionState,
  type MastodonWrite,
  mastodonAuthorSchema,
  externalProvider,
  externalDetailPath,
  externalProfilePath,
  mastodonBatchIds,
  mastodonResourceQuery,
  mastodonResourceSchema,
  mastodonThreadSchema,
  type MastodonResourceQuery,
  mastodonInventoryFor,
  externalObjectIdentity,
  mastodonActorForPost,
  mastodonDiscoveryInstances,
  mastodonOriginLimit,
  legacyMastodonOriginLimit,
  readMastodonInventory,
  mastodonInstance,
  mastodonLocalId,
  mastodonAuthorId,
  mastodonPostId,
} from "./mastodon";
export {
  lemmyCurated,
  lemmySeeds,
  lemmyUrl,
  type LemmyQuery,
  parseLemmyDirectory,
  parseLemmyCommunity,
  parseLemmyPosts,
  parseLemmyPost,
  parseLemmyComments,
} from "./lemmy-reader";
export { mastodonCircuit } from "./mastodon-circuit";
export { createMastodonSync } from "./mastodon-sync";
export { concurrentPublicRead } from "./public-read";
export { watchMastodonClip } from "./mastodon-playback";
export type { MastodonInstance } from "./mastodon";
export { normalizeHashtag, hasHashtag } from "./hashtags";

export {
  blueskyMediaIsExplicit,
  hasRestrictedDiscoveryLabels,
  isExplicitTagOrTopic,
  postHasExplicitMedia,
} from "./content-safety";
export type { BlueskyContentLabels } from "./content-safety";
export {
  isDiscoveryColdStart,
  discoveryContextGap,
  matchesCaptionLanguage,
  cacheCaptionRanks,
} from "./discovery-quality";
export {
  decideFeedAuthority,
  feedAuthorityExpirySeconds,
  feedHeadFreshMs,
  maxFeedHistoryMs,
  feedHistoryStart,
  isFreshDiscoveryTimestamp,
  feedAuthorityKeys,
  feedAuthorityVersion,
  feedMixReportSchema,
  feedSourceStatusSchema,
  feedSourceStreak,
  mediaFeedHealthSchema,
  protocolFeedHealthSchema,
  readFeedHealth,
  sendFeedMixReport,
} from "./feed-authority";
export type {
  FeedMixReport,
  FeedSourceStatus,
  MediaFeedHealth,
  ProtocolFeedHealth,
} from "./feed-authority";
export { consumeSourceBudget } from "./source-budget";
export { BoundedReadQueue } from "./read-queue";
export { SharedReadCache, createRedisReadStore } from "./shared-read-cache";
export type { SharedReadStore } from "./shared-read-cache";

export {
  matchesAvoidedTopic,
  defaultNetworkPreferences,
  networkPreferencesSchema,
  networkPreferencesUpdateSchema,
  networkPreferenceScope,
  topicStrengths,
  normalizeInterest,
  interestSchema,
  NETWORK_LANGUAGES,
} from "./network-preferences";
export { createKnowledgeTopicProvider } from "./knowledge-topics";
export {
  networkTopicSchema,
  networkTopicPageSchema,
  scopedNetworkPreferences,
} from "./network-topics";
export type {
  NetworkTopic,
  NetworkTopicPage,
  NetworkTopicScope,
} from "./network-topics";
export type {
  NetworkPreferences,
  NetworkProfile,
  NetworkSettings,
} from "./network-preferences";

export {
  matchesNetworkInterests,
  networkInterestScore,
  networkInterestTerms,
} from "./network-interest-scope";

export {
  externalPostTopics,
  externalTopicMatch,
  externalRegionalRelevance,
  externalAiDeclaration,
  mergeTopicWeights,
} from "./post-metadata";

export {
  externalTrendingEngagement,
  hasEstablishedEngagement,
  externalTrendingMomentum,
  externalTrendEvidence,
  trendingStrength,
  isExternalTrendingPost,
  MIN_BLUESKY_TRENDING_ENGAGEMENT,
} from "./trending";

export {
  FEED_EVENTS_CHANNEL,
  INVENTORY_EVENTS_CHANNEL,
  DISCOVERY_WATCH_CHANNEL,
  PROTOCOL_INVALIDATIONS_CHANNEL,
  feedChangeSchema,
  shouldReadFeed,
  externalSubscription,
  createFeedWatchdog,
  createFeedReadScheduler,
} from "./feed-events";
export type { FeedChange } from "./feed-events";

export {
  isAuthFeed,
  isAuthFeedUri,
  isAuthenticationNotice,
} from "./bluesky/auth-feeds";
export {
  externalUriSchema,
  externalStateSchema,
  externalMutationSchema,
  externalCommentSchema,
  externalCommentPageSchema,
  feedAvailability,
} from "./interactions";
export type {
  ExternalMutation,
  ExternalComment,
  ExternalCommentPage,
} from "./interactions";

export const discoveryContentSchema = z.enum(["all", "video"]);
export type DiscoveryContent = z.infer<typeof discoveryContentSchema>;

export type DiscoveryMode = "latest" | "personalized" | "trending";
export const discoveryLocaleSchema = z
  .string()
  .regex(
    /^(?:all|(?:ar|bn|de|el|en|es|fr|hi|id|it|ja|ko|mr|nl|pt|ru|sv|ta|te|tr|uk|ur|vi|zh)(?:-[A-Z]{2})?)$/
  );
export const discoveryTopicsSchema = z
  .array(
    z
      .string()
      .trim()
      .min(2)
      .max(80)
      .regex(/^[\p{L}\p{M}\p{N} _-]+$/u)
  )
  .max(5);
export type FeedSource = "all" | "asm" | "bluesky" | "mastodon";

export function includesNativeSource(
  source: FeedSource
): source is "asm" | "all" {
  return source === "asm" || source === "all";
}

export function externalSearchParams(
  source: FeedSource
): Record<string, string> {
  if (source === "asm" || source === "bluesky") {
    return {};
  }
  const mixed = { mixed: "1", federated: "1" };
  return source === "mastodon" ? { ...mixed, source } : mixed;
}

export function externalSelection(source: FeedSource) {
  return source === "mastodon" ? "mastodon" : source === "all";
}

export function externalReplyTarget(post: ExternalPost) {
  return {
    avatarUrl: post.author.avatarUrl ?? null,
    content: post.text,
    createdAt: post.createdAt,
    displayName: post.author.displayName,
    externalParentUri: post.id,
    externalSource: post,
    id: post.id,
    username: post.author.handle,
  };
}

const blueskyFeedbackSchema = z.object({
  authorId: z
    .string()
    .regex(/^did:[a-z]+:[A-Za-z0-9._:%-]+$/)
    .max(256),
  postId: z
    .string()
    .regex(/^at:\/\/did:[^/]+\/app\.bsky\.feed\.post\/[A-Za-z0-9._~-]+$/)
    .max(512),
  scope: z.enum(["post", "author"]),
});
export const externalFeedbackSchema = z.union([
  blueskyFeedbackSchema,
  z
    .object({
      authorId: mastodonAuthorId,
      postId: mastodonPostId,
      scope: z.enum(["post", "author"]),
    })
    .refine((x) => x.postId.startsWith(`${x.authorId}/statuses/`)),
]);
export type ExternalFeedback = z.infer<typeof externalFeedbackSchema>;

export function externalFeedbackKey(feedback: ExternalFeedback): string {
  return `${feedback.scope}:${feedback.scope === "author" ? feedback.authorId : feedback.postId}`;
}

export function mastodonExclusion(key: string) {
  return (
    (key.startsWith("post:") &&
      mastodonPostId.safeParse(key.slice(5)).success) ||
    (key.startsWith("author:") &&
      mastodonAuthorId.safeParse(key.slice(7)).success)
  );
}

export function mergeMastodonExclusions(
  viewer: string,
  current: ReadonlySet<string> | undefined,
  raw: unknown
) {
  const state = z
    .object({
      viewer: z.literal(viewer),
      excluded: z
        .array(z.string().max(200).refine(mastodonExclusion))
        .max(5000),
    })
    .parse(raw);
  return new Set([
    ...[...(current ?? [])].filter((key) => !mastodonExclusion(key)),
    ...state.excluded,
  ]);
}

export function filterExternalRecommendations(
  posts: ExternalPost[],
  excluded: ReadonlySet<string>
): ExternalPost[] {
  return posts.filter(
    (post) =>
      !excluded.has(`post:${post.id}`) &&
      !excluded.has(`author:${post.author.id}`) &&
      !isAuthenticationNotice(post.text)
  );
}

const link = z
  .url()
  .refine((value) => ["https:", "http:"].includes(new URL(value).protocol));
const count = z.number().int().nonnegative();
export const externalAuthorSchema: z.ZodType<ExternalAuthor> = z.object({
  avatarUrl: link.optional(),
  bannerUrl: link.optional(),
  createdAt: z.iso.datetime({ offset: true }).optional(),
  description: z.string().optional(),
  displayName: z.string(),
  handle: z.string(),
  id: z.string(),
  labels: z.array(z.string()),
  labelSources: z
    .array(z.object({ did: z.string().max(2048), value: z.string().max(256) }))
    .max(100)
    .optional(),
  source: z.literal("bluesky"),
  upstreamCounts: z.object({
    followers: count.optional(),
    following: count.optional(),
    posts: count.optional(),
  }),
  url: link,
});
export const externalPostSchema: z.ZodType<ExternalPost> = z.lazy(() =>
  z.object({
    asm: z
      .object({
        amplifications: count,
        amplified: z.boolean(),
        bookmarked: z.boolean(),
        comments: count,
        responses: count.optional(),
      })
      .optional(),
    author: externalAuthorSchema,
    createdAt: z.iso.datetime({ offset: true }),
    discoveryContext: z
      .object({
        interests: z.array(z.string()).max(32),
        level: z.number().int().min(0).max(2),
      })
      .optional(),
    externalLink: z
      .object({
        description: z.string(),
        thumbnailUrl: link.optional(),
        title: z.string(),
        url: link,
      })
      .optional(),
    facets: z
      .object({
        links: z.array(link).max(1000),
        mentions: z.array(z.string().max(2048)).max(1000),
        tags: z.array(z.string().max(640)).max(1000),
      })
      .optional(),
    id: z.string().startsWith("at://"),
    indexedAt: z.iso.datetime({ offset: true }),
    countersObservedAt: z.number().int().nonnegative().optional(),
    labels: z.array(z.string()),
    labelSources: z
      .array(
        z.object({ did: z.string().max(2048), value: z.string().max(256) })
      )
      .max(100)
      .optional(),
    languages: z.array(z.string()),
    media: z
      .array(
        z.object({
          alt: z.string(),
          height: z.number().optional(),
          thumbnailUrl: link.optional(),
          type: z.enum(["image", "video"]),
          url: link,
          width: z.number().optional(),
        })
      )
      .max(8),
    networkRecommendationToken: z.string().max(8000).optional(),
    quote: externalPostSchema.optional(),
    recommendationSources: z
      .array(
        z.object({
          action: z.enum(["like", "repost"]).optional(),
          avatarUrl: z.string().nullable(),
          displayName: z.string(),
          id: z.string(),
          username: z.string(),
        })
      )
      .max(5)
      .optional(),
    replyRoot: z.string().optional(),
    replyTo: z.string().optional(),
    revision: z.string(),
    segments: z.array(z.object({ href: link.optional(), text: z.string() })),
    aiGenerated: z.literal(true).optional(),
    selfLabels: z.array(z.string().max(128)).max(10).optional(),
    source: z.literal("bluesky"),
    tags: z.array(z.string().max(640)).max(8).optional(),
    text: z.string(),
    unavailableQuote: z.boolean().optional(),
    upstreamCounts: z.object({
      likes: count,
      quotes: count,
      replies: count,
      reposts: count,
    }),
    url: link,
  })
);
export const discoveryPageSchema = z.object({
  cursor: z.string().nullable(),
  discoveryLevel: z.number().int().min(0).max(2).optional(),
  items: z.array(externalPostSchema).max(50),
  moreRelatedTopics: z.boolean().optional(),
  partial: z.boolean(),
  sourceStatus: feedSourceStatusSchema.optional(),
});
export const mixedExternalPostSchema = z.union([
  mastodonPostSchema.safeExtend({
    discoveryContext: z
      .object({
        interests: z.array(z.string()).max(32),
        level: z.literal(1),
      })
      .optional(),
  }),
  externalPostSchema,
]);
const mixedDiscoveryPageSchema = discoveryPageSchema.extend({
  items: z.array(mixedExternalPostSchema).max(50),
});
export type DiscoveryPage = z.infer<typeof discoveryPageSchema>;

export type MixedFeedItem<T> =
  | { kind: "asm"; id: string; value: T; createdAt: string }
  | {
      kind: ExternalPost["source"];
      id: string;
      value: ExternalPost;
      createdAt: string;
    };

export function mixFeedItems<T>(
  native: T[],
  external: ExternalPost[],
  options: {
    id: (item: T) => string;
    createdAt: (item: T) => string;
    latest: boolean;
    source: FeedSource;
  }
): MixedFeedItem<T>[] {
  const local: MixedFeedItem<T>[] = includesNativeSource(options.source)
    ? native.map((value) => ({
        createdAt: options.createdAt(value),
        id: `asm:${options.id(value)}`,
        kind: "asm",
        value,
      }))
    : [];
  const remote: MixedFeedItem<T>[] =
    options.source === "asm"
      ? []
      : [
          ...new Map(
            external
              .filter(
                (post) =>
                  options.source === "all" || post.source === options.source
              )
              .map((post) => [post.id, post])
          ).values(),
        ].map((value) => ({
          createdAt: value.createdAt,
          id: `${value.source}:${value.id}`,
          kind: value.source,
          value,
        }));
  if (options.latest) {
    // Parse dates once, including for deep feeds with many interleaved pages.
    const now = Date.now();
    const dated = [...local, ...remote].map((item, index) => ({
      item,
      index,
      time: Math.min(now, Date.parse(item.createdAt) || 0),
    }));
    // oxlint-disable-next-line unicorn/no-array-sort -- Hermes lacks toSorted. This array is local and never shared.
    dated.sort((a, b) => b.time - a.time || a.index - b.index);
    return dated.map(({ item }) => item);
  }
  const ranked = mixRankedNetworks(local, remote);
  if (!local.length || !remote.length) {
    return ranked;
  }
  // Balance sources within the opening screen without giving a week-old
  // post priority over fresh inventory. Keep the tail and thread groups intact.
  const now = Date.now();
  const recent: MixedFeedItem<T>[] = [];
  const older: MixedFeedItem<T>[] = [];
  const limit = Math.min(ranked.length, 20);
  for (let index = 0; index < limit; index += 1) {
    const row = ranked[index];
    if (!row) {
      continue;
    }
    if (isFreshDiscoveryTimestamp(row.createdAt, now, now - 48 * 3_600_000)) {
      recent.push(row);
      if (recent.length === 8) {
        break;
      }
    } else {
      older.push(row);
    }
  }
  if (!older.length || !recent.length) {
    return ranked;
  }
  return [...recent, ...older, ...ranked.slice(recent.length + older.length)];
}

export const feedSourceLabels: Record<FeedSource, string> = {
  all: "All networks",
  mastodon: "Mastodon",
  asm: "ASM",
  bluesky: "Bluesky",
};
export const discoveryModeSchema = z.enum([
  "latest",
  "personalized",
  "trending",
]);
export function discoveryMode(variant: string): DiscoveryMode {
  if (variant === "latest") {
    return "latest";
  }
  if (variant === "trending") {
    return "trending";
  }
  return "personalized";
}

export {
  abortable,
  canRetryRead,
  FeedReadError,
  readJsonBounded,
  retryAfterMs,
  waitForReadRetry,
} from "./transport";

const mixedCursor = z.tuple([z.uuid(), z.uuid()]);
export function splitMixedCursor(cursor: string) {
  return mixedCursor.safeParse(cursor.split(".")).data;
}

interface DiscoveryRequest {
  warmScope?: string;
  surface?: "home" | "explore";
  discoveryLevel?: number;
  topicPage?: number;
  following?: boolean;
  mixed?: boolean;
  federated?: boolean;
  mastodonOnly?: boolean;
  refresh?: boolean;
  content?: DiscoveryContent;
  profile?: string;
  locale?: string;
  baseUrl?: string;
  mode: DiscoveryMode;
  cursor: string | null;
  signal: AbortSignal;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  timeoutMs?: number;
  wait?: typeof waitForReadRetry;
}

const preparedReads = new Map<
  string,
  {
    expires: number;
    read: Promise<DiscoveryPage | null>;
  }
>();
export function discardWarmDiscovery() {
  preparedReads.clear();
}

function warmKey(options: DiscoveryRequest) {
  return JSON.stringify([
    options.warmScope,
    options.baseUrl,
    options.mode,
    options.content ?? "all",
    options.profile,
    options.locale,
    Boolean(options.mixed),
    Boolean(options.federated),
    Boolean(options.mastodonOnly),
  ]);
}

// Single-use, memory-only first pages. A different viewer, preference revision,
// source, locale or media type must never inherit another navigation's result.
export function warmDiscoveryHead(
  options: Omit<
    DiscoveryRequest,
    | "cursor"
    | "signal"
    | "refresh"
    | "following"
    | "surface"
    | "topicPage"
    | "discoveryLevel"
  > & { warmScope: string }
) {
  const request = {
    ...options,
    cursor: null,
    signal: AbortSignal.timeout(5000),
  };
  const key = warmKey(request);
  const now = Date.now();
  if ((preparedReads.get(key)?.expires ?? 0) > now) {
    return;
  }
  for (const [id, entry] of preparedReads) {
    if (entry.expires <= now || preparedReads.size >= 4) {
      preparedReads.delete(id);
    }
  }
  const read = requestDiscoveryPage(request, true)
    .then((page) => (page.items.length && !page.sourceStatus ? page : null))
    .catch(() => null);
  const entry = { expires: now + 30_000, read };
  preparedReads.set(key, entry);
  setTimeout(() => {
    if (preparedReads.get(key) === entry) {
      preparedReads.delete(key);
    }
  }, 30_000);
}

export async function readDiscoveryPage(
  options: DiscoveryRequest
): Promise<DiscoveryPage> {
  if (
    options.warmScope &&
    !options.cursor &&
    !options.refresh &&
    !options.following &&
    options.surface !== "explore" &&
    !options.discoveryLevel &&
    !options.topicPage
  ) {
    const key = warmKey(options);
    const entry = preparedReads.get(key);
    if (entry && entry.expires > Date.now()) {
      preparedReads.delete(key);
      const result = await abortable(entry.read, options.signal);
      if (result) {
        return result;
      }
    }
  }
  return requestDiscoveryPage(options);
}

async function requestDiscoveryPage(
  options: DiscoveryRequest,
  prefetch = false
): Promise<DiscoveryPage> {
  let { cursor } = options;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (options.signal.aborted) {
      throw new DOMException("Request cancelled", "AbortError");
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    options.signal.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, options.timeoutMs ?? 18_000);
    try {
      const query = new URLSearchParams({ mode: options.mode });
      if (options.discoveryLevel) {
        query.set("level", String(options.discoveryLevel));
      }
      if (options.topicPage) {
        query.set("topicPage", String(options.topicPage));
      }
      if (prefetch) {
        query.set("prefetch", "1");
      }
      if (options.refresh) {
        query.set("refresh", "1");
      }
      if (
        options.mastodonOnly ||
        (options.mixed && (!options.following || options.federated))
      ) {
        query.set("mixed", "1");
        if (options.mastodonOnly) {
          query.set("source", "mastodon");
        }
        if (options.federated || options.mastodonOnly) {
          query.set("federated", "1");
          query.set("clips", "1");
        }
      }
      if (options.content) {
        query.set("content", options.content);
      }
      if (options.surface === "explore") {
        query.set("surface", "explore");
      }
      if (options.profile) {
        query.set("profile", options.profile);
      }
      if (options.locale) {
        query.set("locale", options.locale);
      }
      if (cursor) {
        // Keep the primary UUID usable on older servers that ignore the window.
        const parts =
          !options.following && query.has("federated")
            ? splitMixedCursor(cursor)
            : undefined;
        query.set("cursor", parts?.[0] ?? cursor);
        if (parts) {
          query.set("window", parts[1]);
        }
      }
      const response = await abortable(
        (options.fetch ?? fetch)(
          `${options.baseUrl ?? ""}/api/protocols/bluesky/${options.following ? "following" : "discover"}?${query}`,
          { cache: "no-store", signal: controller.signal }
        ),
        controller.signal
      );
      if (!response.ok) {
        void response.body?.cancel().catch(() => null);
        if (response.status === 410 && cursor) {
          cursor = null;
          continue;
        }
        throw new FeedReadError(
          response.status,
          retryAfterMs(response.headers.get("retry-after"))
        );
      }
      const schema = query.has("federated")
        ? mixedDiscoveryPageSchema
        : discoveryPageSchema;
      const page: DiscoveryPage = schema.parse(
        await readJsonBounded(response, 2 * 1024 * 1024, controller.signal)
      );
      const seen = new Set<string>();
      return {
        ...page,
        items: page.items.filter((item) => {
          if (
            (options.mastodonOnly && item.source !== "mastodon") ||
            seen.has(item.id) ||
            isFeedPromotion(item)
          ) {
            return false;
          }
          seen.add(item.id);
          return true;
        }),
      };
    } catch (error) {
      if (options.signal.aborted) {
        throw new DOMException("Request cancelled", "AbortError");
      }
      const failure = controller.signal.aborted
        ? new FeedReadError(408)
        : error;
      const delay = Math.max(
        failure instanceof FeedReadError ? failure.retryAfter : 0,
        500 * 2 ** attempt + Math.floor(Math.random() * 250)
      );
      if (prefetch || !canRetryRead(failure) || attempt === 2 || delay > 5000) {
        throw failure;
      }
      await (options.wait ?? waitForReadRetry)(delay, options.signal);
    } finally {
      clearTimeout(timer);
      options.signal.removeEventListener("abort", abort);
    }
  }
  throw new FeedReadError(504);
}

// Filtered or expired continuations can contain only rows already on screen.
// Advance a bounded number of cursors in one load-more operation.
export async function readDiscoveryWindow(
  options: Parameters<typeof readDiscoveryPage>[0],
  knownIds: ReadonlySet<string>
): Promise<DiscoveryPage> {
  let { cursor } = options;
  const visited = new Set<string>();
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(30_000)]);
  for (let index = 0; index < 3; index += 1) {
    const page = await readDiscoveryPage({ ...options, cursor, signal });
    const items = page.items.filter((item) => !knownIds.has(item.id));
    if (
      items.length ||
      page.sourceStatus ||
      !page.cursor ||
      visited.has(page.cursor) ||
      index === 2
    ) {
      return { ...page, items };
    }
    visited.add(page.cursor);
    ({ cursor } = page);
  }
  throw new FeedReadError(504);
}

export { RedisBoundedStore } from "./bounded-store";
export type { BoundedStore, CacheLease } from "./bounded-store";

export {
  recordPublicSocialEvent,
  recordPublicSocialSnapshot,
  readPublicSocialGraph,
} from "./public-social-graph";

export {
  recommendedAccountSchema,
  recommendedPostSchema,
  discoverySuggestionsSchema,
} from "./suggestions";
export type {
  RecommendedAccount,
  RecommendedPost,
  DiscoverySuggestions,
} from "./suggestions";

export {
  activeNetworkInterests,
  networkPostAllowed,
  networkPostRecommended,
  explorePostVisible,
  externalNetworkPostAllowed,
  externalNetworkPostRecommended,
  externalNetworkInterestScore,
  postNetworkInterestScore,
} from "./network-content-policy";
export type { NetworkPolicyPost } from "./network-content-policy";

export {
  feedRenderPolicy,
  mergeUnreadFeedHead,
  reconcileFeedOrder,
} from "./feed-coordinator";
export type { FeedRenderState } from "./feed-coordinator";
export { canFollowPostAuthor } from "./feed-coordinator";
export {
  isFeedPromotion,
  promotionCard,
  promotionalImageText,
} from "./feed-promotion";
export { groupFeedUpdates, toggleUpdateGroup } from "./feed-updates";
export {
  assessPromotion,
  promotionFeatures,
  promotionModel,
  isPromotionCommentary,
} from "./promotion-intent";
export type { PromotionModel, PromotionHistory } from "./promotion-intent";

export {
  birthdayFields,
  birthdayHint,
  birthdayLabel,
  birthdayParts,
  birthdayPicker,
  changeBirthday,
  emptyBirthday,
  formatBirthday,
} from "./birthday-picker";
export type { BirthdayField } from "./birthday-picker";

export {
  rankFeed,
  rankSnapshot,
  encodeRankTask,
  nativeMomentumScore,
} from "./rank-feed";
export type {
  FeedDiversityConfig,
  ScoredCandidate,
  NativeMomentum,
  RankablePost,
} from "./rank-feed";

export function authorFeedDisplay(input: {
  tab: "posts" | "replies" | "media";
  count: number;
  loading: boolean;
  failed: boolean;
  more: boolean;
}) {
  const { tab, count: visibleCount, loading, failed, more } = input;
  if (failed) {
    return {
      kind: "error" as const,
      message: visibleCount
        ? `Couldn’t load more ${tab}.`
        : `Couldn’t load this profile’s ${tab}.`,
    };
  }
  if (loading) {
    return { kind: "loading" as const };
  }
  if (!visibleCount) {
    return {
      kind: "empty" as const,
      title: more ? `No recent ${tab}` : `No ${tab} to show`,
      description: more
        ? `You can check older ${tab} from this profile.`
        : `Public ${tab} from this profile will appear here.`,
      action: more ? `Check older ${tab}` : null,
    };
  }
  return { kind: more ? ("more" as const) : ("done" as const) };
}

export {
  encodeWorldMixTask,
  findWorldClusters,
  headlineSimhash,
  keywordTopicKeys,
  mixWorldOrder,
  mixWorldSnapshot,
} from "./world-mix";
export type { WorldMixCandidate, WorldRotationState } from "./world-mix";

export {
  DEFAULT_EXPLORE_PEOPLE_LIMIT,
  MAX_EXPLORE_PEOPLE_LIMIT,
  MAX_PEOPLE_CURSOR_LENGTH,
  MAX_PEOPLE_QUERY_LENGTH,
  NEW_JOINER_DAYS,
  NEW_JOINER_MS,
  decodePeopleCursor,
  encodePeopleCursor,
  explorePeopleCursorSchema,
  explorePeopleResponseSchema,
  explorePeopleSourceFilterSchema,
  explorePersonCommunityRoleSchema,
  explorePersonSchema,
  explorePersonSourceSchema,
  interleavePeople,
  isNewJoinerDate,
  joinedAgoLabel,
  personKey,
  updatePeopleFollow,
} from "./people";
export type {
  ExplorePeopleCursor,
  ExplorePeopleResponse,
  ExplorePeopleSourceFilter,
  ExplorePerson,
  ExplorePersonSource,
} from "./people";

export interface LibraryAvailability {
  unavailableBluesky?: number;
  unavailableMastodon?: number;
}

function unavailableByProvider(amount: number | undefined, provider: string) {
  return amount && Number.isSafeInteger(amount) && amount > 0
    ? `${amount} ${provider} ${amount === 1 ? "post is" : "posts are"} unavailable.`
    : "";
}
export function unavailablePostNotice(page?: LibraryAvailability) {
  return unavailablePostDetails(page)?.message ?? "";
}

export function unavailablePostDetails(page?: LibraryAvailability) {
  const bluesky = unavailableByProvider(page?.unavailableBluesky, "Bluesky");
  const mastodon = unavailableByProvider(page?.unavailableMastodon, "Mastodon");
  if (!bluesky && !mastodon) {
    return null;
  }
  return {
    bluesky,
    mastodon,
    message: [bluesky, mastodon].filter(Boolean).join(" "),
  };
}
export {
  blueskyCollection,
  collectionEndpoint,
  collectionPath,
  generatorDetails,
  togglePackMember,
  generatorUri,
  starterPackPreview,
  starterPackUri,
  importStarterPack,
} from "./bluesky/collections";
export {
  blueskyLabelDecision,
  labelChoices,
  labelGroups,
  labelerDid,
  readsAdvisories,
} from "./bluesky/labels";
export type { BlueskyLabels } from "./bluesky/labels";

export interface DiscoveryPosition {
  cursor: string | null;
  level: number;
  topicPage: number;
  pages: number;
}

export type ProgressiveDiscoveryPage = DiscoveryPage & {
  nextPosition: DiscoveryPosition | null;
};

export const initialDiscoveryPosition: DiscoveryPosition = {
  cursor: null,
  level: 0,
  pages: 0,
  topicPage: 0,
};

export function nextDiscoveryPosition(
  position: DiscoveryPosition,
  page: DiscoveryPage
): DiscoveryPosition | null {
  if (page.cursor && page.cursor !== position.cursor) {
    return { ...position, cursor: page.cursor, pages: position.pages + 1 };
  }
  if (position.level === 0) {
    return { cursor: null, level: 1, pages: 0, topicPage: 0 };
  }
  if (position.level === 1) {
    return page.moreRelatedTopics
      ? { cursor: null, level: 1, pages: 0, topicPage: position.topicPage + 1 }
      : { cursor: null, level: 2, pages: 0, topicPage: 0 };
  }
  return null;
}

// Each load can move through the focused, neighboring and broad pools without recycling a head.
export async function readProgressiveDiscovery(
  options: Parameters<typeof readDiscoveryWindow>[0],
  position: DiscoveryPosition,
  known: ReadonlySet<string>,
  read = readDiscoveryWindow,
  maximumLevel = 2
): Promise<ProgressiveDiscoveryPage> {
  let current = position;
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(30_000)]);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each bounded read depends on the previous pool's continuation.
    const page = await read(
      {
        ...options,
        cursor: current.cursor,
        discoveryLevel: current.level,
        signal,
        topicPage: current.topicPage,
      },
      known
    );
    if (page.sourceStatus) {
      return { ...page, nextPosition: null };
    }
    if (page.partial && !page.items.length && !page.cursor) {
      throw new Error(
        "Recommendations are temporarily unavailable. Please retry."
      );
    }
    const continuation = nextDiscoveryPosition(current, page);
    const nextPosition =
      continuation && continuation.level <= maximumLevel ? continuation : null;
    if (
      options.content !== "video" &&
      maximumLevel === 1 &&
      current.level === 0 &&
      nextPosition?.level === 1 &&
      page.items.length > 0 &&
      page.items.length < 5 &&
      attempt < 2
    ) {
      const seen = new Set(known);
      for (const item of page.items) {
        seen.add(item.id);
      }
      // An optional top-up must not discard a working exact page or skip its next cursor.
      // oxlint-disable-next-line no-await-in-loop -- only after exhausting exact matches.
      const extra = await read(
        {
          ...options,
          cursor: null,
          discoveryLevel: 1,
          topicPage: 0,
          signal: AbortSignal.any([signal, AbortSignal.timeout(250)]),
        },
        seen
      ).catch(() => null);
      if (signal.aborted) {
        throw new DOMException("Request cancelled", "AbortError");
      }
      if (
        !extra ||
        extra.sourceStatus ||
        (extra.partial && !extra.items.length)
      ) {
        return { ...page, nextPosition };
      }
      const next = nextDiscoveryPosition(nextPosition, extra);
      return {
        ...extra,
        items: [
          ...page.items,
          ...extra.items.filter((item) => !seen.has(item.id)),
        ],
        partial: page.partial || extra.partial,
        nextPosition: next?.level === 1 ? next : null,
      };
    }
    if (
      page.items.length ||
      (options.content === "video" && Boolean(page.cursor)) ||
      !nextPosition ||
      attempt === 2
    ) {
      return { ...page, nextPosition };
    }
    current = nextPosition;
  }
  throw new Error("Discovery did not advance");
}
