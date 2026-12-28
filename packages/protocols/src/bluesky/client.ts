// Response chunks must be read in order and cancelled immediately when the byte budget is exceeded.
// oxlint-disable no-await-in-loop
import {
  Client,
  l,
  XrpcInvalidResponseError,
  XrpcResponseError,
} from "@atproto/lex";
import { app, com } from "@bsky/sdk/lexicons";
import { z } from "zod";

import { BoundedCache } from "../cache";
import type { ProtocolCache } from "../cache";
import { ProtocolError } from "../contracts";
import type {
  ExternalAuthor,
  ExternalPage,
  ExternalPost,
  ExternalThread,
  ProtocolCapabilities,
  ProtocolObserver,
} from "../contracts";
import { BoundedReadQueue } from "../read-queue";
import {
  abortable,
  readJsonBounded,
  retryAfterMs,
  waitForReadRetry,
} from "../transport";
import { isAuthFeed, isAuthFeedUri } from "./auth-feeds";
import { blueskyCollection } from "./collections";
import {
  extractThread,
  normalizeAuthor,
  normalizePost,
  publicLabels,
} from "./normalize";
import {
  actorSchema,
  feedPageSchema,
  feedUriSchema,
  starterPackUriSchema,
  listUriSchema,
  postUriSchema,
  postsSchema,
  postViewSchema,
  profileSchema,
  threadResponseSchema,
} from "./schemas";

export {
  isAuthFeed,
  isAuthFeedUri,
  isAuthenticationNotice,
} from "./auth-feeds";
export {
  createAuthenticatedClient,
  createBlueskySession,
  publishBlueskyLike,
  publishBlueskyReply,
  publishBlueskyRepost,
  resolveBlueskyHandle,
} from "./authenticated";
export type {
  BlueskyAuthSession,
  BlueskyCredentials,
  BlueskyRecordResult,
} from "./authenticated";

const popularFeedsQuery = l.query(
  "app.bsky.unspecced.getPopularFeedGenerators",
  l.params({
    cursor: l.optional(l.string()),
    limit: l.optional(l.integer({ maximum: 100, minimum: 1 })),
    query: l.string(),
  }),
  app.bsky.feed.getSuggestedFeeds.$output
);

export const blueskyCapabilities: ProtocolCapabilities = {
  authenticatedWrites: false,
  liveEvents: true,
  profileTabs: ["posts", "replies", "media"],
  publicFeeds: true,
  publicProfiles: true,
  source: "bluesky",
};

export type ProtocolFetch = (
  url: string,
  init: RequestInit
) => Promise<Response>;
export interface BlueskyClientOptions {
  queueWaitMs?: number;
  allowExplicitMedia?: boolean;
  allowAdvisories?: boolean;
  fetch?: ProtocolFetch;
  repositoryFetch?: ProtocolFetch;
  cache?: ProtocolCache;
  observe?: ProtocolObserver;
  timeoutMs?: number;
  maxResponseBytes?: number;
  maxConcurrentRequests?: number;
  now?: () => number;
  maxRetries?: number;
  wait?: typeof waitForReadRetry;
}

const postSearchOperations = new Set([
  "app.bsky.feed.searchPosts",
  "app.bsky.feed.searchPostsV2",
]);

// These AppView reads return collections or a typed 400 for a missing declaration.
// A route-level 404 must not discard queued posts or authorize an unchecked author.
const publicFeedPaths = new Set([
  "/xrpc/app.bsky.feed.getPosts",
  "/xrpc/app.bsky.feed.getAuthorFeed",
  "/xrpc/app.bsky.feed.getFeed",
  "/xrpc/app.bsky.feed.getSuggestedFeeds",
  "/xrpc/app.bsky.unspecced.getPopularFeedGenerators",
]);

export function isBlueskyEndpoint404(target: URL): boolean {
  return (
    target.origin === "https://public.api.bsky.app" &&
    (publicFeedPaths.has(target.pathname) ||
      (target.pathname === "/xrpc/com.atproto.repo.getRecord" &&
        target.searchParams.get("collection") ===
          "app.bsky.actor.contentVisibilityDeclaration" &&
        target.searchParams.get("rkey") === "self"))
  );
}

const unresolvedGenerator = "Public generator could not be resolved";

function resourceKey(operation: string, parameters: Record<string, string>) {
  return `${operation}:${parameters.feed ?? parameters.actor ?? parameters.repo ?? parameters.q ?? parameters.uri ?? parameters.list ?? parameters.starterPack ?? parameters.uris ?? ""}:${parameters.collection ?? ""}`;
}

const pageOptionsSchema = z.object({
  cursor: z.string().min(1).max(4096).optional(),
  hasVideo: z.boolean().optional(),
  language: z
    .string()
    .max(100)
    .regex(/^[a-zA-Z0-9,;-]+$/)
    .optional(),
  limit: z.number().int().min(1).max(50).default(20),
  since: z.iso.datetime().optional(),
  tag: z.string().min(1).max(64).optional(),
  until: z.iso.datetime().optional(),
});
export interface FeedReadOptions {
  tag?: string;
  hasVideo?: boolean;
  includePins?: boolean;
  limit?: number;
  cursor?: string;
  language?: string;
  since?: string;
  until?: string;
}
export type AuthorFeedTab = "posts" | "replies" | "media";

function managedRepositoryOrigin(raw: string): string | undefined {
  if (
    /^https:\/\/(?:bsky\.social|[a-z0-9-]+\.(?:us-east|us-west)\.host\.bsky\.network)\/?$/.test(
      raw
    )
  ) {
    return new URL(raw).origin;
  }
}

async function boundedJson(
  response: Response,
  maxBytes: number,
  signal: AbortSignal
): Promise<unknown> {
  try {
    return await readJsonBounded(response, maxBytes, signal);
  } catch {
    throw new ProtocolError(
      signal.aborted ? "unavailable" : "invalid_response",
      "Upstream returned invalid data"
    );
  }
}

export class BlueskyClient {
  private readonly allowExplicitMedia: boolean;
  private readonly allowAdvisories: boolean;
  private readonly options: Required<
    Pick<
      BlueskyClientOptions,
      | "timeoutMs"
      | "maxResponseBytes"
      | "maxConcurrentRequests"
      | "now"
      | "fetch"
      | "maxRetries"
      | "wait"
    >
  >;
  private readonly cache: ProtocolCache;
  private readonly observe?: ProtocolObserver;
  private readonly repositoryFetch: ProtocolFetch;
  private readonly rpc: Client;
  private readonly pending = new Map<
    string,
    Promise<{ value: unknown; observedAt: number }>
  >();
  private readonly unavailable = new Map<
    string,
    { until: number; code: "restricted" | "unavailable" | "invalid_input" }
  >();
  private active = 0;
  private readonly readQueue?: BoundedReadQueue;
  private readonly blockedUntil = new Map<string, number>();
  private generation = 0;
  // Operations are fixed RPC names. A failing profile endpoint must not disable post reads.
  private readonly circuits = new Map<
    string,
    {
      failures: number;
      lastFailureAt: number;
      circuitUntil: number;
      probing: boolean;
    }
  >();
  private readonly shutdown = new AbortController();

  close(): void {
    this.shutdown.abort();
    this.readQueue?.close();
    this.invalidate();
  }

  constructor(options: BlueskyClientOptions = {}) {
    this.allowAdvisories = options.allowAdvisories ?? false;
    this.allowExplicitMedia = options.allowExplicitMedia ?? false;
    this.options = {
      fetch: options.fetch ?? fetch,
      maxConcurrentRequests: options.maxConcurrentRequests ?? 4,
      maxResponseBytes: options.maxResponseBytes ?? 2 * 1024 * 1024,
      maxRetries: options.maxRetries ?? 1,
      now: options.now ?? Date.now,
      timeoutMs: options.timeoutMs ?? 10_000,
      wait: options.wait ?? waitForReadRetry,
    };
    for (const value of [
      this.options.timeoutMs,
      this.options.maxResponseBytes,
      this.options.maxConcurrentRequests,
    ]) {
      if (!Number.isSafeInteger(value) || value <= 0) {
        throw new RangeError("Client limits must be positive safe integers");
      }
    }
    if (
      !Number.isInteger(this.options.maxRetries) ||
      this.options.maxRetries < 0 ||
      this.options.maxRetries > 2
    ) {
      throw new RangeError("Read retries must be between zero and two");
    }
    if (options.queueWaitMs) {
      this.readQueue = new BoundedReadQueue({
        concurrency: this.options.maxConcurrentRequests,
        maxQueued: 32,
        maxWaitMs: options.queueWaitMs,
      });
    }
    this.cache = options.cache ?? new BoundedCache({ now: this.options.now });
    this.observe = options.observe;
    this.repositoryFetch = options.repositoryFetch ?? this.options.fetch;
    this.rpc = new Client((path, init) => this.fetchBounded(path, init), {
      validateRequest: true,
      validateResponse: true,
    });
  }

  invalidate(target?: string): void {
    if (!target) {
      this.generation += 1;
      this.cache.clear();
      return;
    }
    const encoded = encodeURIComponent(target);
    this.cache.deleteMatching?.(
      (key) => key.includes(target) || key.includes(encoded)
    );
  }

  async allowsRecommendations(did: string): Promise<boolean> {
    const parsed = actorSchema.safeParse(did);
    if (!parsed.success) {
      throw new ProtocolError("invalid_input", "Invalid Bluesky account");
    }
    const actor = parsed.data;
    const visibility = this.request(
      "content_visibility",
      { actor },
      z.object({ allowed: z.boolean() }),
      300_000
    );
    const profile = (async () => {
      if (this.allowExplicitMedia) {
        return true;
      }
      try {
        await this.getProfile(actor);
        return true;
      } catch (error) {
        // A validated DID with a missing profile cannot enter recommendations.
        if (
          error instanceof ProtocolError &&
          (error.code === "restricted" || error.code === "invalid_input")
        ) {
          return false;
        }
        throw error;
      }
    })();
    // Hold the hydration slot until both parallel reads have released their transport slots.
    const [result, safeAuthor] = await Promise.allSettled([
      visibility,
      profile,
    ]);
    if (safeAuthor.status === "fulfilled" && !safeAuthor.value) {
      return false;
    }
    if (result.status === "rejected") {
      throw result.reason;
    }
    if (safeAuthor.status === "rejected") {
      throw safeAuthor.reason;
    }
    return result.value.allowed;
  }

  async getProfile(actor: string): Promise<ExternalAuthor> {
    const parsed = actorSchema.safeParse(actor);
    if (!parsed.success) {
      throw new ProtocolError("invalid_input", "Invalid Bluesky account");
    }
    const data = await this.request(
      "app.bsky.actor.getProfile",
      { actor: parsed.data },
      profileSchema,
      300_000
    );
    return normalizeAuthor(data, this.allowExplicitMedia, this.allowAdvisories);
  }

  async getPublicSocialRecords(actor: string) {
    const parsed = actorSchema.safeParse(actor);
    if (!parsed.success) {
      throw new ProtocolError("invalid_input", "Invalid Bluesky account");
    }
    const repo = parsed.data;
    const identity = repo.startsWith("did:plc:")
      ? await this.request(
          "repo_identity",
          { repo },
          z.object({ origin: z.string().url() }),
          15 * 60_000
        )
      : { origin: "https://bsky.social" };
    const collections = [
      "app.bsky.feed.like",
      "app.bsky.feed.repost",
      "app.bsky.graph.follow",
    ] as const;
    const pages = await Promise.all(
      collections.map(async (collection) => {
        const page = await this.request(
          "com.atproto.repo.listRecords",
          {
            collection,
            limit: "50",
            origin: identity.origin,
            repo,
            reverse: "true",
          },
          z.object({
            records: z
              .array(
                z.object({ uri: z.string().max(2300), value: z.unknown() })
              )
              .max(50),
          }),
          60_000
        );
        return page.records.flatMap((record) => {
          const value = z
            .object({
              createdAt: z.iso.datetime({ offset: true }).optional(),
              subject:
                collection === "app.bsky.graph.follow"
                  ? z.string().startsWith("did:")
                  : z.object({ uri: postUriSchema }),
            })
            .safeParse(record.value);
          if (
            !value.success ||
            !record.uri.startsWith(`at://${repo}/${collection}/`)
          ) {
            return [];
          }
          const actions = {
            "app.bsky.feed.like": "like",
            "app.bsky.feed.repost": "repost",
            "app.bsky.graph.follow": "follow",
          } as const;
          const action = actions[collection];
          return [
            {
              action,
              at:
                action === "follow"
                  ? this.options.now()
                  : Date.parse(value.data.createdAt ?? ""),
              rkey: record.uri.split("/").at(-1) ?? "",
              target:
                typeof value.data.subject === "string"
                  ? value.data.subject
                  : value.data.subject.uri,
            },
          ];
        });
      })
    );
    return pages
      .flat()
      .filter(
        (entry) =>
          Number.isFinite(entry.at) &&
          entry.at > this.options.now() - 7 * 86_400_000
      );
  }

  async searchActors(query: string, limit = 6): Promise<ExternalAuthor[]> {
    const page = await this.searchActorsPage(query, limit);
    return page.items;
  }

  async searchActorsPage(
    query: string,
    limit: number,
    cursor?: string
  ): Promise<ExternalPage<ExternalAuthor>> {
    const parsed = z
      .object({
        cursor: z.string().min(1).max(4096).optional(),
        limit: z.number().int().min(1).max(20),
        query: z.string().trim().min(1).max(80),
      })
      .safeParse({ cursor, limit, query });
    if (!parsed.success) {
      throw new ProtocolError("invalid_input", "Invalid profile search");
    }
    const page = await this.request(
      "app.bsky.actor.searchActors",
      {
        ...(cursor ? { cursor } : {}),
        limit: String(parsed.data.limit),
        q: parsed.data.query,
      },
      z.object({
        actors: z.array(z.unknown()).max(100),
        cursor: z.string().min(1).max(4096).optional(),
      }),
      120_000
    );
    const authors: ExternalAuthor[] = [];
    for (const value of page.actors) {
      const profile = profileSchema.safeParse(value);
      if (!profile.success) {
        continue;
      }
      try {
        authors.push(
          normalizeAuthor(
            profile.data,
            this.allowExplicitMedia,
            this.allowAdvisories
          )
        );
      } catch (error) {
        if (!(error instanceof ProtocolError)) {
          throw error;
        }
      }
    }
    return { items: authors.slice(0, limit), cursor: page.cursor ?? null };
  }

  async getAuthorFeed(
    actor: string,
    tab: AuthorFeedTab = "posts",
    options: FeedReadOptions = {}
  ): Promise<ExternalPage<ExternalPost>> {
    const parsed = actorSchema.safeParse(actor);
    const validatedTab = z.enum(["posts", "replies", "media"]).safeParse(tab);
    if (!parsed.success || !validatedTab.success) {
      throw new ProtocolError("invalid_input", "Invalid author feed");
    }
    // Check the account's current public visibility before exposing its author feed.
    const author = await this.getProfile(parsed.data);
    const filterByTab = {
      media: "posts_with_media",
      posts: "posts_no_replies",
      replies: "posts_with_replies",
    };
    const filter = filterByTab[tab];
    const page = await this.feed(
      "app.bsky.feed.getAuthorFeed",
      {
        actor: author.id,
        filter,
        ...(options.includePins === undefined
          ? {}
          : { includePins: String(options.includePins) }),
      },
      options
    );
    return {
      ...page,
      items: page.items.filter(
        (post) => tab !== "replies" || Boolean(post.replyTo)
      ),
    };
  }

  private async resolveCollection(input: string, kind: "feed" | "pack") {
    const record = blueskyCollection(input);
    if (!record || record.kind !== kind) {
      throw new ProtocolError("invalid_input", "Invalid Bluesky collection");
    }
    const [actor] = record.uri.slice(5).split("/");
    if (!actor || actor.startsWith("did:")) {
      return record.uri;
    }
    const profile = await this.getProfile(actor);
    if (profile.handle.toLowerCase() !== actor.toLowerCase()) {
      throw new ProtocolError("invalid_response", "Unverified Bluesky handle");
    }
    return record.uri.replace(`at://${actor}/`, `at://${profile.id}/`);
  }

  async getStarterPack(input: string) {
    const parsed = starterPackUriSchema.safeParse(
      await this.resolveCollection(input, "pack")
    );
    if (!parsed.success) {
      throw new ProtocolError("invalid_input", "Invalid starter pack");
    }
    const { starterPack } = await this.request(
      "app.bsky.graph.getStarterPack",
      { starterPack: parsed.data },
      z.object({
        starterPack: z.object({
          uri: starterPackUriSchema,
          labels: profileSchema.shape.labels,
          creator: profileSchema,
          record: z.object({ name: z.string().max(1024), list: listUriSchema }),
          list: z.object({
            uri: listUriSchema,
            labels: profileSchema.shape.labels,
          }),
        }),
      }),
      30_000
    );
    publicLabels(starterPack.labels);
    publicLabels(starterPack.list.labels);
    const creator = normalizeAuthor(starterPack.creator);
    const { list } = starterPack.record;
    if (
      starterPack.uri !== parsed.data ||
      creator.id !== parsed.data.split("/")[2] ||
      starterPack.list.uri !== list ||
      list.split("/")[2] !== parsed.data.split("/")[2]
    ) {
      throw new ProtocolError(
        "invalid_response",
        "Starter pack identity mismatch"
      );
    }
    const members = new Map<string, ExternalAuthor>();
    let cursor: string | undefined;
    for (let i = 0; i < 3; i += 1) {
      const page = await this.request(
        "app.bsky.graph.getList",
        { list, limit: "100", ...(cursor ? { cursor } : {}) },
        z.object({
          cursor: z.string().max(4096).optional(),
          list: z.object({
            uri: listUriSchema,
            labels: profileSchema.shape.labels,
          }),
          items: z
            .array(
              z.object({
                subject: profileSchema,
                subjectOptedOut: z.boolean().optional(),
              })
            )
            .max(100),
        }),
        30_000
      );
      publicLabels(page.list.labels);
      if (page.list.uri !== list) {
        throw new ProtocolError(
          "invalid_response",
          "Starter list identity mismatch"
        );
      }
      for (const { subject, subjectOptedOut } of page.items) {
        if (subjectOptedOut) {
          continue;
        }
        try {
          const author = normalizeAuthor(subject);
          members.set(author.id, author);
        } catch (error) {
          if (!(
            error instanceof ProtocolError && error.code === "restricted"
          )) {
            throw error;
          }
        }
      }
      if (!page.cursor || members.size >= 150) {
        break;
      }
      if (page.cursor === cursor) {
        throw new ProtocolError("invalid_response", "Repeated list cursor");
      }
      ({ cursor } = page);
    }
    return {
      name: starterPack.record.name,
      uri: parsed.data,
      members: [...members.values()].slice(0, 150),
    };
  }

  async getFeed(
    feed: string,
    options: FeedReadOptions = {}
  ): Promise<ExternalPage<ExternalPost>> {
    const parsed = feedUriSchema.safeParse(
      await this.resolveCollection(feed, "feed")
    );
    if (!parsed.success) {
      throw new ProtocolError("invalid_input", "Invalid Bluesky feed");
    }
    if (isAuthFeedUri(parsed.data)) {
      throw new ProtocolError(
        "restricted",
        "This feed requires authentication"
      );
    }
    const page = await this.feed(
      "app.bsky.feed.getFeed",
      { feed: parsed.data },
      options
    );
    return page;
  }

  async getSuggestedFeeds(
    options: { query?: string; cursor?: string; limit?: number } = {}
  ): Promise<{
    cursor: string | null;
    items: {
      uri: string;
      displayName: string;
      description?: string;
      contentMode?: string;
      likeCount?: number;
    }[];
  }> {
    const parsed = z
      .object({
        cursor: z.string().min(1).max(4096).optional(),
        limit: z.number().int().min(1).max(50).default(24),
        query: z.string().trim().min(2).max(80).optional(),
      })
      .safeParse(options);
    if (!parsed.success) {
      throw new ProtocolError("invalid_input", "Invalid feed discovery");
    }
    const page = await this.request(
      parsed.data.query
        ? "app.bsky.unspecced.getPopularFeedGenerators"
        : "app.bsky.feed.getSuggestedFeeds",
      {
        ...(parsed.data.query ? { query: parsed.data.query } : {}),
        limit: String(parsed.data.limit),
        ...(parsed.data.cursor ? { cursor: parsed.data.cursor } : {}),
      },
      z.object({
        cursor: z.string().optional(),
        feeds: z
          .array(
            z.object({
              contentMode: z.string().optional(),
              description: z.string().optional(),
              displayName: z.string(),
              likeCount: z.number().int().nonnegative().optional(),
              uri: feedUriSchema,
            })
          )
          .max(100),
      }),
      300_000
    );
    // A public catalog can keep recommending a deleted generator. Reserve the
    // bounded discovery slots for working sources, including on catalog cache hits.
    const items = page.feeds.filter(
      (feed) => !isAuthFeed(feed) && !this.isFeedQuarantined(feed.uri)
    );
    return { cursor: page.cursor ?? null, items };
  }

  isFeedQuarantined(uri: string) {
    const failure = this.unavailable.get(
      resourceKey("app.bsky.feed.getFeed", { feed: uri })
    );
    return !!failure && failure.until > this.options.now();
  }

  async searchPosts(
    query: string,
    sort: "latest" | "top",
    options: FeedReadOptions = {}
  ): Promise<ExternalPage<ExternalPost>> {
    const parsedQuery = z.string().trim().min(1).max(80).safeParse(query);
    const parsed = pageOptionsSchema.safeParse(options);
    if (
      !parsedQuery.success ||
      !parsed.success ||
      !["latest", "top"].includes(sort)
    ) {
      throw new ProtocolError("invalid_input", "Invalid post search");
    }
    const video = parsed.data.hasVideo === true;
    const { value: page, observedAt } = await this.requestWithTime(
      video ? "app.bsky.feed.searchPostsV2" : "app.bsky.feed.searchPosts",
      {
        limit: String(parsed.data.limit),
        ...(video
          ? { hasVideo: "true", query: parsedQuery.data }
          : { q: parsedQuery.data }),
        sort: video && sort === "latest" ? "recent" : sort,
        ...(parsed.data.tag && !video ? { tag: parsed.data.tag } : {}),
        ...(parsed.data.since ? { since: parsed.data.since } : {}),
        ...(parsed.data.until ? { until: parsed.data.until } : {}),
        ...(parsed.data.cursor ? { cursor: parsed.data.cursor } : {}),
        ...(parsed.data.language
          ? {
              [video ? "languages" : "lang"]:
                parsed.data.language.split("-")[0] ?? "en",
            }
          : {}),
      },
      z.object({
        cursor: z.string().optional(),
        posts: z.array(z.unknown()).max(100),
      }),
      30_000
    );
    const items: ExternalPost[] = [];
    for (const value of page.posts) {
      const post = postViewSchema.safeParse(value);
      if (!post.success) {
        continue;
      }
      try {
        items.push({
          ...normalizePost(
            post.data,
            0,
            this.allowExplicitMedia,
            this.allowAdvisories
          ),
          countersObservedAt: observedAt,
        });
      } catch (error) {
        // Poison posts are skipped; completeness is handled by callers.
        if (error instanceof ProtocolError) {
          continue;
        }
        continue;
      }
    }
    return { cursor: page.cursor ?? null, items };
  }

  async getPost(uri: string): Promise<ExternalPost | null> {
    const parsed = postUriSchema.safeParse(uri);
    if (!parsed.success) {
      throw new ProtocolError("invalid_input", "Invalid Bluesky post");
    }
    const posts = await this.getPosts([parsed.data]);
    return posts.find((post) => post.id === uri) ?? null;
  }

  async getPosts(
    uris: string[],
    requireComplete = false
  ): Promise<ExternalPost[]> {
    const parsed = z.array(postUriSchema).min(1).max(25).safeParse(uris);
    if (!parsed.success) {
      throw new ProtocolError("invalid_input", "Invalid Bluesky posts");
    }
    const { value: page, observedAt } = await this.requestWithTime(
      "app.bsky.feed.getPosts",
      { uris: JSON.stringify([...new Set(parsed.data)].toSorted()) },
      postsSchema,
      120_000
    );
    const posts: ExternalPost[] = [];
    for (const value of page.posts) {
      const post = postViewSchema.safeParse(value);
      if (!post.success && requireComplete) {
        throw new ProtocolError(
          "invalid_response",
          "Post lookup could not verify source visibility"
        );
      }
      if (!post.success || !parsed.data.includes(post.data.uri)) {
        continue;
      }
      try {
        posts.push({
          ...normalizePost(
            post.data,
            0,
            this.allowExplicitMedia,
            this.allowAdvisories
          ),
          countersObservedAt: observedAt,
        });
      } catch (error) {
        if (requireComplete) {
          throw error instanceof ProtocolError
            ? error
            : new ProtocolError(
                "invalid_response",
                "Post normalization failed"
              );
        }
        // Poison posts must not fail the batch; skip unless completeness is required.
        if (error instanceof ProtocolError) {
          continue;
        }
        // Convert unexpected normalize failures to invalid_response so the
        // batch resolves with the remaining valid posts.
        continue;
      }
    }
    return posts;
  }

  async getPostThread(uri: string, depth = 3): Promise<ExternalThread> {
    const parsed = postUriSchema.safeParse(uri);
    if (!parsed.success) {
      throw new ProtocolError("invalid_input", "Invalid Bluesky post");
    }
    const clampedDepth = Math.max(0, Math.min(depth, 10));
    const data = await this.request(
      "app.bsky.feed.getPostThread",
      {
        depth: String(clampedDepth),
        parentHeight: "0",
        uri: parsed.data,
      },
      threadResponseSchema,
      120_000
    );
    return extractThread(
      data.thread,
      150,
      this.allowExplicitMedia,
      this.allowAdvisories
    );
  }

  private async feed(
    operation: string,
    parameters: Record<string, string>,
    options: FeedReadOptions
  ): Promise<ExternalPage<ExternalPost>> {
    const parsed = pageOptionsSchema.safeParse(options);
    if (!parsed.success) {
      throw new ProtocolError("invalid_input", "Invalid feed pagination");
    }
    const params = {
      ...parameters,
      limit: String(parsed.data.limit),
      ...(parsed.data.cursor ? { cursor: parsed.data.cursor } : {}),
    };
    const { value: page, observedAt } = await this.requestWithTime(
      operation,
      params,
      feedPageSchema,
      parsed.data.cursor ? 180_000 : 60_000,
      parsed.data.language
    );
    const unique = new Map<string, ExternalPost>();
    for (const entry of page.feed) {
      const post = postViewSchema.safeParse(entry.post);
      if (!post.success) {
        continue;
      }
      try {
        const normalized = normalizePost(
          post.data,
          0,
          this.allowExplicitMedia,
          this.allowAdvisories
        );
        unique.set(normalized.id, {
          ...normalized,
          countersObservedAt: observedAt,
        });
      } catch (error) {
        if (!(error instanceof ProtocolError)) {
          throw error;
        }
      }
    }
    return { cursor: page.cursor ?? null, items: [...unique.values()] };
  }

  private async request<Schema extends z.ZodType>(
    operation: string,
    parameters: Record<string, string>,
    schema: Schema,
    ttlMs: number,
    language?: string
  ): Promise<z.output<Schema>> {
    const result = await this.requestWithTime(
      operation,
      parameters,
      schema,
      ttlMs,
      language
    );
    return result.value;
  }

  private async requestWithTime<Schema extends z.ZodType>(
    operation: string,
    parameters: Record<string, string>,
    schema: Schema,
    ttlMs: number,
    language?: string
  ): Promise<{ value: z.output<Schema>; observedAt: number }> {
    const start = this.options.now();
    const query = new URLSearchParams(parameters);
    query.sort();
    const key = `${this.generation}:${operation}:${language ?? ""}:${query}`;
    const resource = postSearchOperations.has(operation)
      ? `${operation}:${query}`
      : resourceKey(operation, parameters);
    const continuationResource = `${resource}:cursor:${parameters.cursor ?? ""}`;
    const resourceFailure = [
      this.unavailable.get(resource),
      this.unavailable.get(continuationResource),
    ].find((failure) => failure && failure.until > this.options.now());
    if (resourceFailure && resourceFailure.until > this.options.now()) {
      throw new ProtocolError(
        resourceFailure.code,
        "Public resource is cooling down",
        Math.ceil((resourceFailure.until - this.options.now()) / 1000)
      );
    }
    this.unavailable.delete(resource);
    this.unavailable.delete(continuationResource);
    const cached = this.cache.get(key);
    if (cached) {
      this.report({
        durationMs: this.options.now() - start,
        operation,
        outcome: "cache_hit",
      });
      try {
        const entry = z
          .object({
            observedAt: z.number().int().nonnegative(),
            value: z.unknown(),
          })
          .parse(JSON.parse(cached));
        return {
          observedAt: entry.observedAt,
          value: schema.parse(entry.value),
        };
      } catch {
        this.invalidate();
      }
    }
    let pending = this.pending.get(key);
    if (!pending) {
      if (
        this.pending.size >= 64 ||
        (!this.readQueue && this.active >= this.options.maxConcurrentRequests)
      ) {
        throw new ProtocolError("capacity", "Protocol reader is busy", 1);
      }
      if (this.shutdown.signal.aborted) {
        throw new ProtocolError("cancelled", "Protocol reader is stopping");
      }
      const circuit = this.circuits.get(operation) ?? {
        failures: 0,
        lastFailureAt: 0,
        circuitUntil: 0,
        probing: false,
      };
      this.circuits.set(operation, circuit);
      if (
        circuit.circuitUntil > this.options.now() ||
        (circuit.circuitUntil > 0 && circuit.probing)
      ) {
        throw new ProtocolError(
          "unavailable",
          "Protocol reader is recovering",
          Math.max(
            1,
            Math.ceil((circuit.circuitUntil - this.options.now()) / 1000)
          )
        );
      }
      const probe = circuit.circuitUntil > 0;
      if (probe) {
        circuit.probing = true;
      }
      const { generation } = this;
      pending = (async () => {
        try {
          const load = () => this.load(operation, query, language);
          const value = this.readQueue
            ? await this.readQueue.run(load, this.shutdown.signal)
            : await load();
          const observedAt = this.options.now();
          const validated = schema.safeParse(value);
          if (!validated.success) {
            throw new ProtocolError(
              "invalid_response",
              "Upstream returned an unexpected response"
            );
          }
          if (this.generation === generation) {
            this.cache.set(
              key,
              JSON.stringify({ value: validated.data, observedAt }),
              ttlMs
            );
          }
          circuit.failures = 0;
          circuit.circuitUntil = 0;
          return { value: validated.data, observedAt };
        } catch (error) {
          if (
            error instanceof ProtocolError &&
            ["unavailable", "invalid_response"].includes(error.code) &&
            ![
              "app.bsky.feed.getFeed",
              "content_visibility",
              "com.atproto.repo.listRecords",
              "repo_identity",
              "app.bsky.feed.searchPosts",
              "app.bsky.feed.searchPostsV2",
            ].includes(operation)
          ) {
            const now = this.options.now();
            if (now - circuit.lastFailureAt > 30_000) {
              circuit.failures = 0;
            }
            circuit.failures += 1;
            circuit.lastFailureAt = now;
            if (probe || circuit.failures >= 5) {
              // Jitter avoids synchronized retry storms after a shared outage.
              const jitter = 0.8 + Math.random() * 0.4;
              circuit.circuitUntil = now + Math.ceil(30_000 * jitter);
            }
          } else if (probe) {
            // A non-availability response (e.g. rate limit, input error, auth) proves upstream is reachable.
            circuit.failures = 0;
            circuit.circuitUntil = 0;
          }
          if (
            error instanceof ProtocolError &&
            (["restricted", "unavailable"].includes(error.code) ||
              (operation === "app.bsky.feed.getFeed" &&
                error.code === "invalid_response") ||
              (operation === "com.atproto.repo.listRecords" &&
                error.code === "invalid_input") ||
              ((operation === "repo_identity" ||
                operation === "app.bsky.actor.getProfile") &&
                error.code === "invalid_input") ||
              (operation === "app.bsky.feed.getFeed" &&
                error.code === "invalid_input"))
          ) {
            for (const [id, entry] of this.unavailable) {
              if (entry.until <= this.options.now()) {
                this.unavailable.delete(id);
              }
            }
            if (this.unavailable.size >= 256) {
              this.unavailable.delete(
                this.unavailable.keys().next().value ?? ""
              );
            }
            let cooldownMs =
              operation === "app.bsky.feed.getFeed" ? 60_000 : 5000;
            if (error.code === "restricted" || error.code === "invalid_input") {
              cooldownMs = 300_000;
            }
            if (error.message === unresolvedGenerator) {
              cooldownMs = 3_600_000;
            }
            const failedResource =
              operation === "app.bsky.feed.getFeed" &&
              parameters.cursor &&
              (error.code === "invalid_response" ||
                (error.code === "invalid_input" &&
                  error.message !== unresolvedGenerator))
                ? continuationResource
                : resource;
            this.unavailable.set(failedResource, {
              code:
                error.code === "restricted" || error.code === "invalid_input"
                  ? error.code
                  : "unavailable",
              until: this.options.now() + cooldownMs,
            });
          }
          throw error;
        } finally {
          if (probe) {
            circuit.probing = false;
          }
          this.pending.delete(key);
        }
      })();
      this.pending.set(key, pending);
    }
    try {
      const result = await pending;
      const value = schema.parse(result.value);
      this.report({
        durationMs: this.options.now() - start,
        operation,
        outcome: "success",
      });
      return { value, observedAt: result.observedAt };
    } catch (error) {
      const failure =
        error instanceof ProtocolError
          ? error
          : new ProtocolError(
              "unavailable",
              "Bluesky is temporarily unavailable"
            );
      let resourceKind: string | undefined;
      if (parameters.feed) {
        resourceKind = parameters.cursor
          ? "generator_cursor"
          : "generator_head";
        if (failure.message === unresolvedGenerator) {
          resourceKind = "unresolved_generator";
        }
      }
      this.report({
        code: failure.code,
        durationMs: this.options.now() - start,
        operation,
        outcome: "error",
        resource: resourceKind,
      });
      throw failure;
    }
  }

  private async load(
    operation: string,
    query: URLSearchParams,
    language?: string
  ): Promise<unknown> {
    const options = {
      headers: language ? { "accept-language": language } : undefined,
      maxRetries: 0,
    };
    try {
      if (operation === "repo_identity") {
        const did = z
          .string()
          .regex(/^did:plc:[a-z0-9]+$/)
          .parse(query.get("repo"));
        const response = await this.fetchBounded(
          `/${did}`,
          {},
          "https://plc.directory"
        );
        const identity = z
          .object({
            id: z.literal(did),
            service: z.array(
              z.object({
                id: z.string(),
                serviceEndpoint: z.string(),
                type: z.unknown(),
              })
            ),
          })
          .safeParse(await response.json());
        const endpoint = identity.data?.service.find(
          (service) =>
            (service.id === "#atproto_pds" ||
              service.id === `${did}#atproto_pds`) &&
            service.type === "AtprotoPersonalDataServer"
        )?.serviceEndpoint;
        const origin = endpoint ? managedRepositoryOrigin(endpoint) : undefined;
        if (!origin) {
          throw new ProtocolError(
            "restricted",
            "Public repository host is unsupported"
          );
        }
        return { origin };
      }
      if (operation === "com.atproto.repo.listRecords") {
        const origin = managedRepositoryOrigin(query.get("origin") ?? "");
        if (!origin) {
          throw new ProtocolError(
            "restricted",
            "Public repository host is unsupported"
          );
        }
        query.delete("origin");
        const response = await this.fetchBounded(
          `/xrpc/com.atproto.repo.listRecords?${query}`,
          { headers: options.headers },
          origin
        );
        return await response.json();
      }
      if (operation === "content_visibility") {
        try {
          const record = await this.rpc.call(
            com.atproto.repo.getRecord,
            {
              collection: "app.bsky.actor.contentVisibilityDeclaration",
              repo: actorSchema.parse(query.get("actor")),
              rkey: "self",
            },
            options
          );
          const declaration = z
            .object({
              hideFromAlgorithmicRecommendations: z.boolean().default(false),
            })
            .parse(record.value);
          return { allowed: !declaration.hideFromAlgorithmicRecommendations };
        } catch (error) {
          if (
            error instanceof XrpcResponseError &&
            error.error === "RecordNotFound"
          ) {
            return { allowed: true };
          }
          throw error;
        }
      }
      if (operation === "app.bsky.actor.getProfile") {
        return await this.rpc.call(
          app.bsky.actor.getProfile,
          { actor: actorSchema.parse(query.get("actor")) },
          options
        );
      }
      if (operation === "app.bsky.feed.getPosts") {
        return await this.rpc.call(
          app.bsky.feed.getPosts,
          {
            uris: z
              .array(postUriSchema)
              .min(1)
              .max(25)
              .parse(JSON.parse(query.get("uris") ?? "[]")),
          },
          options
        );
      }
      if (operation === "app.bsky.feed.getPostThread") {
        try {
          return await this.rpc.call(
            app.bsky.feed.getPostThread,
            {
              depth: Number(query.get("depth") ?? "3"),
              parentHeight: Number(query.get("parentHeight") ?? "0"),
              uri: postUriSchema.parse(query.get("uri")),
            },
            options
          );
        } catch (error) {
          if (
            error instanceof XrpcResponseError &&
            error.error === "NotFound"
          ) {
            return {
              thread: {
                $type: "app.bsky.feed.defs#notFoundPost",
                notFound: true,
                uri: query.get("uri") ?? "",
              },
            };
          }
          throw error;
        }
      }
      const page = {
        cursor: query.get("cursor") ?? undefined,
        limit: query.get("limit") ? Number(query.get("limit")) : undefined,
      };
      if (operation === "app.bsky.graph.getStarterPack") {
        return await this.rpc.call(
          app.bsky.graph.getStarterPack,
          { starterPack: starterPackUriSchema.parse(query.get("starterPack")) },
          options
        );
      }
      if (operation === "app.bsky.graph.getList") {
        return await this.rpc.call(
          app.bsky.graph.getList,
          { list: listUriSchema.parse(query.get("list")), ...page },
          options
        );
      }
      if (operation === "app.bsky.actor.searchActors") {
        return await this.rpc.call(
          app.bsky.actor.searchActors,
          { ...page, q: query.get("q") ?? "" },
          options
        );
      }
      if (operation === "app.bsky.unspecced.getPopularFeedGenerators") {
        return await this.rpc.call(
          popularFeedsQuery,
          { ...page, query: query.get("query") ?? "" },
          options
        );
      }
      if (operation === "app.bsky.feed.getSuggestedFeeds") {
        return await this.rpc.call(
          app.bsky.feed.getSuggestedFeeds,
          page,
          options
        );
      }
      if (operation === "app.bsky.feed.searchPostsV2") {
        return await this.rpc.call(
          app.bsky.feed.searchPostsV2,
          {
            ...page,
            hasVideo: query.get("hasVideo") === "true",
            languages: query.has("languages")
              ? query.getAll("languages")
              : undefined,
            query: query.get("query") ?? "",
            since: query.get("since") ?? undefined,
            sort: query.get("sort") ?? "top",
            until: query.get("until") ?? undefined,
          },
          options
        );
      }
      if (operation === "app.bsky.feed.searchPosts") {
        return await this.rpc.call(
          app.bsky.feed.searchPosts,
          {
            ...page,
            lang: query.get("lang") ?? undefined,
            q: query.get("q") ?? "",
            since: query.get("since") ?? undefined,
            sort: query.get("sort") ?? "top",
            tag: query.has("tag") ? query.getAll("tag") : undefined,
            until: query.get("until") ?? undefined,
          },
          options
        );
      }
      if (operation === "app.bsky.feed.getAuthorFeed") {
        return await this.rpc.call(
          app.bsky.feed.getAuthorFeed,
          {
            actor: actorSchema.parse(query.get("actor")),
            ...(query.has("includePins")
              ? { includePins: query.get("includePins") === "true" }
              : {}),
            filter: query.get("filter") ?? "posts_no_replies",
            ...page,
          },
          options
        );
      }
      if (operation === "app.bsky.feed.getFeed") {
        return await this.rpc.call(
          app.bsky.feed.getFeed,
          { feed: feedUriSchema.parse(query.get("feed")), ...page },
          options
        );
      }
      throw new ProtocolError(
        "invalid_input",
        "Unsupported public Bluesky operation"
      );
    } catch (error) {
      if (error instanceof ProtocolError) {
        throw error;
      }
      if (error instanceof Error && error.cause instanceof ProtocolError) {
        throw error.cause;
      }
      if (error instanceof XrpcInvalidResponseError) {
        throw new ProtocolError(
          "invalid_response",
          "Bluesky returned invalid Lexicon data"
        );
      }
      throw new ProtocolError(
        "unavailable",
        "Bluesky is temporarily unavailable"
      );
    }
  }

  private async fetchBounded(
    path: string,
    init: RequestInit,
    repositoryOrigin?: string
  ): Promise<Response> {
    this.active += 1;
    try {
      for (let attempt = 0; ; attempt += 1) {
        const signal = AbortSignal.any([
          this.shutdown.signal,
          AbortSignal.timeout(this.options.timeoutMs),
        ]);
        try {
          let origin = "https://public.api.bsky.app";
          if (repositoryOrigin) {
            origin = repositoryOrigin;
          } else if (
            path.startsWith("/xrpc/app.bsky.feed.searchPosts?") ||
            path.startsWith("/xrpc/app.bsky.feed.searchPostsV2?")
          ) {
            origin = "https://api.bsky.app";
          }
          const target = new URL(path, origin);
          const generator =
            target.pathname === "/xrpc/app.bsky.feed.getFeed"
              ? target.searchParams.get("feed")
              : null;
          const scope = generator ? `${origin}:${generator}` : origin;
          const remaining =
            Math.max(
              this.blockedUntil.get(origin) ?? 0,
              this.blockedUntil.get(scope) ?? 0
            ) - this.options.now();
          if (remaining > 0) {
            throw new ProtocolError(
              "rate_limited",
              "Upstream is cooling down",
              Math.ceil(remaining / 1000)
            );
          }
          const response = await abortable(
            (repositoryOrigin ? this.repositoryFetch : this.options.fetch)(
              target.href,
              {
                ...init,
                redirect: "error",
                signal,
              }
            ),
            signal
          );
          if (
            response.status === 503 &&
            response.headers.get("x-asm-worker-busy") === "1"
          ) {
            await response.body?.cancel();
            throw new ProtocolError("capacity", "Read worker is busy", 1);
          }
          if (!response.ok) {
            if (
              response.status === 400 &&
              path.startsWith("/xrpc/app.bsky.feed.getFeed?")
            ) {
              const body = await boundedJson(
                response,
                Math.min(8192, this.options.maxResponseBytes),
                signal
              ).catch(() => null);
              if (
                body &&
                typeof body === "object" &&
                "error" in body &&
                body.error === "InvalidRequest" &&
                "message" in body &&
                typeof body.message === "string" &&
                /^could not resolve feed\b/iu.test(body.message)
              ) {
                throw new ProtocolError("invalid_input", unresolvedGenerator);
              }
            }
            if (
              response.status === 400 &&
              (path.startsWith("/xrpc/com.atproto.repo.getRecord?") ||
                path.startsWith("/xrpc/app.bsky.feed.getPostThread?"))
            ) {
              return Response.json(
                await abortable(
                  boundedJson(response, this.options.maxResponseBytes, signal),
                  signal
                ),
                { status: 400 }
              );
            }
            const profile =
              target.pathname === "/xrpc/app.bsky.actor.getProfile";
            const thread =
              target.pathname === "/xrpc/app.bsky.feed.getPostThread";
            if (response.status === 404 && (profile || thread)) {
              const body = await boundedJson(
                response,
                Math.min(8192, this.options.maxResponseBytes),
                signal
              ).catch(() => null);
              if (body && typeof body === "object" && "error" in body) {
                if (thread && body.error === "NotFound") {
                  return Response.json(body, { status: 404 });
                }
                if (profile && body.error === "ProfileNotFound") {
                  throw new ProtocolError(
                    "invalid_input",
                    "Public read failed"
                  );
                }
              }
            } else {
              await response.body?.cancel();
            }
            if (response.status === 429) {
              const baseWaitMs =
                retryAfterMs(
                  response.headers.get("retry-after"),
                  this.options.now()
                ) ?? 30_000;
              // Nonnegative jitter only delays past the requested pause;
              // retrying before Retry-After expires would cause another 429.
              const jitteredMs =
                baseWaitMs + Math.floor(Math.random() * baseWaitMs * 0.25);
              const wait = Math.ceil(jitteredMs / 1000);
              const now = this.options.now();
              for (const [key, until] of this.blockedUntil) {
                if (until <= now) {
                  this.blockedUntil.delete(key);
                }
              }
              if (
                this.blockedUntil.size >= 256 &&
                !this.blockedUntil.has(scope)
              ) {
                this.blockedUntil.delete(
                  this.blockedUntil.keys().next().value ?? ""
                );
              }
              this.blockedUntil.set(
                scope,
                Math.max(this.blockedUntil.get(scope) ?? 0, now + jitteredMs)
              );
              throw new ProtocolError(
                "rate_limited",
                "Bluesky requested a pause",
                wait
              );
            }
            if (response.status === 401 || response.status === 403) {
              throw new ProtocolError(
                "restricted",
                "Public access is unavailable"
              );
            }
            const unavailable =
              response.status >= 500 ||
              response.status === 408 ||
              (response.status === 404 &&
                (profile || thread || isBlueskyEndpoint404(target)));
            throw new ProtocolError(
              unavailable ? "unavailable" : "invalid_input",
              "Public read failed",
              unavailable
                ? Math.ceil(
                    (retryAfterMs(
                      response.headers.get("retry-after"),
                      this.options.now()
                    ) ?? 5000) / 1000
                  )
                : undefined
            );
          }
          return Response.json(
            await abortable(
              boundedJson(response, this.options.maxResponseBytes, signal),
              signal
            )
          );
        } catch (error) {
          if (this.shutdown.signal.aborted) {
            throw new ProtocolError("cancelled", "Protocol reader is stopping");
          }
          const failure =
            error instanceof ProtocolError
              ? error
              : new ProtocolError(
                  "unavailable",
                  "Bluesky is temporarily unavailable"
                );
          if (
            failure.code !== "unavailable" ||
            attempt >= this.options.maxRetries
          ) {
            throw failure;
          }
          this.report({
            code: failure.code,
            durationMs: 0,
            operation: "read.retry",
            outcome: "error",
          });
          await this.options.wait(
            Math.min(1000, 250 * 2 ** attempt) +
              Math.floor(Math.random() * 250),
            this.shutdown.signal
          );
        }
      }
    } finally {
      this.active -= 1;
    }
  }

  private report(diagnostic: Parameters<ProtocolObserver>[0]): void {
    // Observability failures must not fail a content request.
    try {
      this.observe?.(diagnostic);
    } catch {
      // Observers are optional and may fail independently of reads.
    }
  }
}
export { readBlueskyAccountStatus } from "./lifecycle";
