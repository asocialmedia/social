import { createHash } from "node:crypto";

import {
  promotionPolicy,
  and,
  or,
  communityVisibilityWhere,
  getPostDataQuery,
  getSubscribedCommunityIds,
  hydrateViewCounts,
  mapPostData,
  NETWORK_FEED_TTL_SECONDS,
  topicFeatures,
  networkLanguageMatches,
  networkRegionalAffinity,
  networkSql,
  prisma,
  cacheRedis,
  registerFeedActivity,
  cleanTopics,
  prepareTopicOrder,
  preparationKey,
  redis,
  prepareCandidate,
  networkSocialCandidates,
  computeVisibilityWeight,
  scheduleRanking,
  getNotInterestedPostIds,
  NetworkPreferenceConflictError,
  toPrismaDateTime,
} from "@asm/db";
import type { PostData, PostsPage, UserProfile, RefreshOptions } from "@asm/db";
import {
  isFeedPromotion,
  nativeMomentumScore,
  networkInterestTerms,
  SharedReadCache,
  BoundedReadQueue,
  createRedisReadStore,
  isDiscoveryColdStart,
  feedHistoryStart,
} from "@asm/protocols/discovery";
import type { NativeMomentum } from "@asm/protocols/discovery";
import { z } from "zod";

import { feedPostView } from "@/lib/posts/feed-post-view";
import {
  networkPostAllowed,
  postNetworkInterestScore,
} from "@/lib/posts/network-content-policy";
import {
  isGuestQualityPost,
  isTrendingPost,
} from "@/lib/posts/trending-eligibility";
import {
  uniqueFeedContent,
  spaceRepeatedPrompts,
} from "@/lib/posts/unique-feed-content";
import { relatedFeedTopics } from "@/lib/protocols/recommendations";

import { exploreTopics } from "./explore-topics";
import { admitFeedRead } from "./feed-admission";
import { readFeedAuthority, reportFeedServing } from "./feed-authority";
import { feedTiming } from "./feed-timing";
import type { FeedTiming } from "./feed-timing";
import { reportRecommendationHealth } from "./health";
import { diversifyExploreCandidates } from "./mix-explore";
import { nativeCandidateIds } from "./native-candidates";
import { nativePrefetch } from "./native-prefetch";
import type { NetworkFeedContext } from "./network-context";
import { networkFeedContext } from "./network-context";
import { signNetworkObservation } from "./network-observation";
import { platformVisibilityVersion } from "./platform-visibility";
import { readServedIds, recordServedIds, servedSetKey } from "./served-set";
import { containsTopic } from "./topic-match";

const snapshotSchema = z.object({
  anchor: z.string().default(() => new Date().toISOString()),
  candidateOffset: z.number().int().min(0).max(100_000).default(0),
  ids: z.array(z.string()).max(400),
  level: z.number().int().min(0).max(2).default(0),
  initialSeeds: z.array(z.string()),
  maximumLevel: z.number().int().min(0).max(2),
  served: z.array(z.string()).max(4000),
  moreCandidates: z.boolean().default(false),
  scope: z.string(),
  seen: z.array(z.string()).max(2000).default([]),
});

export function nativeDiscoveryDepth(
  focused: boolean,
  interestCount: number,
  seedCount: number
) {
  if (!focused) {
    return 0;
  }
  if (interestCount) {
    return 1;
  }
  // An unseeded first read already includes the broad pool.
  return seedCount ? 2 : 0;
}

export function networkTopicAffinity(
  text: string,
  topics: string[],
  profile: UserProfile
): number {
  const normalized = text.normalize("NFKC").toLowerCase();
  const declared = new Set(
    topics.map((topic) => topic.toLowerCase().replaceAll("-", " "))
  );
  let affinity = 0;
  const weights = {
    ...profile.expandedEntityWeights,
    ...profile.tagWeights,
    ...profile.sessionTagWeights,
  };
  for (const [raw, weight] of Object.entries(weights)) {
    const topic = raw.toLowerCase().replaceAll("-", " ");
    if (declared.has(topic) || containsTopic(normalized, topic)) {
      affinity += Math.max(0, weight);
    }
  }
  return affinity;
}

function nativeFeatures(posts: PostData[]) {
  return topicFeatures(
    posts.map((post) => ({
      id: post.id,
      text: post.content,
      declared: [
        ...(post.semanticTags ?? []),
        ...post.tags.map((tag) => tag.name),
      ],
      shared: post.communityId === null && !post.explicitContent,
    })),
    cacheRedis
  );
}

const headCache = new SharedReadCache({
  deadlineMs: 15_000,
  parse: (value) => z.string().parse(value),
  queue: new BoundedReadQueue({
    // Admission already bounds foreground work to 32; a second eight-job gate serialized distinct viewers.
    concurrency: 32,
    maxQueued: 128,
    maxWaitMs: 5000,
  }),
  store: createRedisReadStore(cacheRedis),
  ttlMs: 15_000,
});

export async function networkNativeFeed(
  request: Request,
  userId: string | (() => Promise<string>),
  mode: "personalized" | "trending" | "latest",
  contentKind: "post" | "gust" = "post"
) {
  try {
    return await admitFeedRead(request, async () => {
      const viewerId =
        typeof userId === "function"
          ? await feedTiming(request).measure("auth", userId)
          : userId;
      return await readNetworkNativeFeed(request, viewerId, mode, contentKind);
    });
  } catch (error) {
    reportRecommendationHealth("native-feed", false, error, request.signal);
    return feedTiming(request).finish(
      Response.json(
        { error: "Feed is busy. Try again shortly." },
        {
          headers: { "cache-control": "private, no-store", "retry-after": "2" },
          status: 503,
        }
      ),
      "native"
    );
  }
}

export function nativeRefreshOptions(
  query: URLSearchParams,
  userId: string,
  profileId: string,
  revision: number,
  contentKind: "post" | "gust",
  mode: "personalized" | "trending" = "personalized"
): RefreshOptions {
  const params = new URLSearchParams({ profile: profileId });
  if (mode === "trending") {
    params.set("mode", mode);
  }
  for (const name of ["surface", "source", "locale", "take"]) {
    const value = query.get(name);
    if (value !== null) {
      params.set(name, value);
    }
  }
  const nativeQuery = params.toString();
  return {
    userId,
    contentKind,
    nativeQuery,
    pageSize: 20,
    networkScope: JSON.stringify(["native-v1", revision, nativeQuery]),
  };
}

export async function prepareNetworkHead(options: RefreshOptions) {
  if (options.nativeQuery === undefined || !options.userId) {
    return false;
  }
  const request = new Request(`https://feed.invalid/?${options.nativeQuery}`, {
    signal: AbortSignal.timeout(12_000),
  });
  const query = new URL(request.url).searchParams;
  const context = await networkFeedContext(
    options.userId,
    query.get("profile") ?? undefined
  );
  const kind = options.contentKind ?? "post";
  const mode = query.get("mode") === "trending" ? "trending" : "personalized";
  const current = nativeRefreshOptions(
    query,
    options.userId,
    context.selected.id,
    context.revision,
    kind,
    mode
  );
  const key = preparationKey(current);
  if (key !== preparationKey(options)) {
    return false;
  }
  const owner = crypto.randomUUID();
  if (!(await redis.set(`${key}:lease`, owner, "EX", 20, "NX"))) {
    return false;
  }
  const response = await buildNetworkNativeFeed(
    request,
    options.userId,
    mode,
    kind,
    context,
    feedTiming(request),
    { key, owner }
  );
  const roots = cleanTopics(context.selected.interests);
  if (mode === "personalized" && roots.length) {
    const index = Math.floor(Date.now() / 60_000) % roots.length;
    await prepareTopicOrder(roots[index]).catch(() => false);
  }
  return response.status === 204;
}

async function readNetworkNativeFeed(
  request: Request,
  userId: string,
  mode: "personalized" | "trending" | "latest",
  contentKind: "post" | "gust"
) {
  const timing = feedTiming(request);
  try {
    const query = new URL(request.url).searchParams;
    const context = await timing.measure("features", () =>
      networkFeedContext(userId || undefined, query.get("profile") ?? undefined)
    );
    // A freshness probe must observe new arrivals instead of replaying a cached head.
    if (
      mode === "latest" &&
      query.get("refresh") === "1" &&
      !query.has("cursor")
    ) {
      return timing.finish(
        await buildNetworkNativeFeed(
          request,
          userId,
          mode,
          contentKind,
          context,
          timing
        ),
        "native"
      );
    }
    // Empty cursor keys are malformed continuations and must not restart the feed.
    const cursorParam = query.get("cursor");
    if (cursorParam !== null) {
      if (cursorParam === "") {
        return timing.finish(
          Response.json({ error: "Refresh this feed" }, { status: 410 }),
          "native"
        );
      }
      return timing.finish(
        await buildNetworkNativeFeed(
          request,
          userId,
          mode,
          contentKind,
          context,
          timing
        ),
        "native"
      );
    }
    // The served count is part of the key so a viewer with history gets a fresh
    // ordering, while concurrent loads of the same page still share one read.
    // Both histories affect head ranking when a viewer switches surfaces.
    const servedCounts = userId
      ? await Promise.all(
          ["home", "explore"].map((surface) =>
            redis
              .zcard(servedSetKey(userId, `${surface}:${contentKind}:${mode}`))
              .catch(() => 0)
          )
        )
      : [0, 0];
    const recentServedPages = await Promise.all(
      ["home", "explore"].map((surface) =>
        readServedIds(userId, `${surface}:${contentKind}:${mode}`, 50)
      )
    );
    const [visibilityVersion, version] = await Promise.all([
      platformVisibilityVersion(),
      userId
        ? redis.get(`rec:suggestions:version:${userId}`).catch(() => null)
        : "guest",
    ]);
    const key = `rec:native-head:v13:{${createHash("sha256")
      .update(
        JSON.stringify([
          userId,
          context.selected.id,
          context.revision,
          version,
          visibilityVersion,
          mode,
          contentKind,
          query.get("surface"),
          query.get("take"),
          query.get("locale"),
          query.get("source"),
          nativePrefetch(query),
          servedCounts,
          recentServedPages,
        ])
      )
      .digest("hex")}}`;
    const activity =
      !nativePrefetch(query) &&
      mode !== "latest" &&
      userId &&
      process.env.ASM_FEED_REFRESH === "1" &&
      process.env.ASM_SCHEDULER_URL &&
      process.env.ASM_SCHEDULER_TOKEN &&
      query.get("refresh") !== "1"
        ? nativeRefreshOptions(
            query,
            userId,
            context.selected.id,
            context.revision,
            contentKind,
            mode
          )
        : undefined;
    let built = false;
    let body = await timing.measure("cache", () =>
      headCache.read(
        key,
        async () => {
          built = true;
          const prepared = activity
            ? await redis.getdel(preparationKey(activity)).catch(() => null)
            : null;
          if (prepared && /^[a-f0-9-]{36}$/u.test(prepared)) {
            const url = new URL(request.url);
            url.searchParams.set("cursor", `nf1.${prepared}.0`);
            const page = await buildNetworkNativeFeed(
              new Request(url, { signal: request.signal }),
              userId,
              mode,
              contentKind,
              context,
              timing
            );
            if (page.ok) {
              return page.text();
            }
          }
          const response = await buildNetworkNativeFeed(
            request,
            userId,
            mode,
            contentKind,
            context,
            timing
          );
          if (!response.ok) {
            throw new Error(`Native feed returned ${response.status}`);
          }
          return response.text();
        },
        request.signal
      )
    );
    if (!built) {
      // A classifier decision can arrive during the cache TTL. Retain the
      // generation and consumed cursor so filtered slots cannot repeat a page.
      const cached: PostsPage = JSON.parse(body);
      const policy = await promotionPolicy(cached.posts, userId);
      const visible = cached.posts.filter(
        (post) => !policy.suppressed.has(post.id) && !isFeedPromotion(post)
      );
      if (visible.length !== cached.posts.length) {
        body = JSON.stringify({ ...cached, posts: visible });
      }
    }
    if (activity) {
      const { after } = await import("next/server");
      after(async () => {
        await registerFeedActivity(activity, context.selected.interests).catch(
          () => false
        );
      });
    }
    reportRecommendationHealth("native-feed", true);
    return timing.finish(
      new Response(body, {
        headers: {
          "cache-control": "private, no-store",
          "content-type": "application/json",
          vary: "Cookie",
        },
      }),
      "native"
    );
  } catch (error) {
    if (error instanceof NetworkPreferenceConflictError) {
      return timing.finish(
        Response.json(
          { error: "Choose an available recommendation profile" },
          { status: 409 }
        ),
        "native"
      );
    }
    reportRecommendationHealth("native-feed", false, error, request.signal);
    return timing.finish(
      Response.json(
        { error: "Feed is temporarily unavailable" },
        {
          headers: { "cache-control": "private, no-store", "retry-after": "2" },
          status: 503,
        }
      ),
      "native"
    );
  }
}

async function buildNetworkNativeFeed(
  request: Request,
  userId: string,
  mode: "personalized" | "trending" | "latest",
  contentKind: "post" | "gust",
  context: NetworkFeedContext,
  timing: FeedTiming,
  preparation?: { key: string; owner: string }
) {
  const query = new URL(request.url).searchParams;
  const exploring = query.get("surface") === "explore";
  const homePostFeed = !exploring && contentKind === "post";
  const neighboringTopics = exploreTopics(
    context.profile,
    context.selected.interests,
    context.preferences.avoidedTopics,
    context.topicScope
  );
  const focused = mode !== "latest" && query.get("source") !== "asm";
  const relatedSeeds = focused ? relatedFeedTopics(context) : [];
  const focusedSeeds = context.selected.interests.length
    ? networkInterestTerms(context.selected.interests, context.topicScope)
    : [
        ...new Set([
          ...context.selected.interests,
          ...Object.keys(context.profile.tagWeights),
          ...Object.keys(context.profile.expandedEntityWeights ?? {}),
        ]),
      ].slice(0, 40);
  let initialSeeds = exploring ? neighboringTopics : focusedSeeds;
  let maximumLevel = nativeDiscoveryDepth(
    focused,
    context.selected.interests.length,
    initialSeeds.length
  );
  const scope = `v15:${focused ? "focused" : "native"}:${exploring ? "explore" : "home"}:${userId || "guest"}:${context.selected.id}:${context.revision}:${context.topicScope?.version ?? "exact"}:${mode}:${contentKind}`;
  const coldStart = isDiscoveryColdStart(
    context.selected.interests,
    context.profile,
    "persona" in context ? context.persona.signalCount : 0
  );
  const social = await timing.measure("graph", () =>
    networkSocialCandidates(userId)
  );
  const socialById = new Map(social.native.map((entry) => [entry.id, entry]));
  const cursor = query.get("cursor") ?? undefined;
  const take = query.get("take") ?? (contentKind === "gust" ? "10" : "20");
  // Clamp numerically instead of falling back: `take=0` used to mean "the default
  // page", so a client asking for nothing got a full page.
  const requestedTake = Math.trunc(Number(take));
  const pageSize =
    Number.isFinite(requestedTake) && requestedTake > 0
      ? Math.min(20, requestedTake)
      : 20;
  let ids: string[] = [];
  let generation = crypto.randomUUID();
  let offset = 0;
  let canContinue = true;
  let level = 0;
  let candidateOffset = 0;
  let moreCandidates = false;
  let seen: string[] = [];
  let served: string[] = [];
  let anchor = new Date().toISOString();
  let buildBatch = !cursor;
  if (cursor) {
    const match =
      /^nf1\.(?<generation>[a-f\d-]{36})\.(?<offset>\d{1,4})$/i.exec(cursor);
    if (!match?.groups?.generation || !match.groups.offset) {
      return Response.json({ error: "Refresh this feed" }, { status: 410 });
    }
    ({ generation } = match.groups);
    offset = Number(match.groups.offset);
    const stored = await redis
      .get(`rec:network-feed:v1:${generation}`)
      .catch(() => null);
    const parsed = snapshotSchema.safeParse(stored ? JSON.parse(stored) : null);
    if (!parsed.success || parsed.data.scope !== scope) {
      return Response.json({ error: "Refresh this feed" }, { status: 410 });
    }
    ({
      ids,
      level,
      candidateOffset,
      moreCandidates,
      seen,
      anchor,
      served,
      initialSeeds,
      maximumLevel,
    } = parsed.data);
    if (offset >= ids.length) {
      generation = crypto.randomUUID();
      seen = [...new Set([...seen, ...ids])].slice(-2000);
      if (moreCandidates) {
        candidateOffset += 180;
      } else {
        // With no explicit interests there are no related-interest seeds to query.
        level = maximumLevel === 2 && level < 2 ? 2 : level + 1;
        candidateOffset = 0;
      }
      if (level > maximumLevel || (mode === "latest" && level > 0)) {
        return Response.json({ nextCursor: null, posts: [] });
      }
      offset = 0;
      buildBatch = true;
    }
  }
  // Anchor every continuation to the same rolling window, including Explore and Gusts.
  const notBefore = toPrismaDateTime(
    new Date(feedHistoryStart(exploring ? "explore" : mode, Date.parse(anchor)))
  );
  // Posts.createdAt stores UTC wall time without a timezone.
  const candidateAnchor = toPrismaDateTime(new Date(anchor)).toString();
  const candidateNotBefore = notBefore.toString();
  const stopRetrieval = timing.start("retrieval");
  // Keep each surface's record and consider both when ranking a fresh head.
  const servedFeed = `${exploring ? "explore" : "home"}:${contentKind}:${mode}`;
  // Only a fresh head asks what this viewer already saw; a continuation page
  // belongs to the same snapshot and must not shift under the reader.
  if (!cursor && mode !== "latest") {
    const servedGroups = await Promise.all(
      ["home", "explore"].map((surface) =>
        readServedIds(userId, `${surface}:${contentKind}:${mode}`)
      )
    );
    served = [...new Set(servedGroups.flat())];
  }
  // Ranking re-sorts by score, which would discard the retrieval query's
  // served-last ordering. Demote seen ids in the score instead so a refresh
  // reaches new posts while a thin pool still fills the page.
  const servedSet = new Set(served);
  const recentPeerIds = new Set(
    buildBatch && !cursor && mode !== "latest"
      ? await readServedIds(
          userId,
          `${exploring ? "home" : "explore"}:${contentKind}:${mode}`,
          pageSize
        )
      : []
  );
  const servedPenalty = (score: number, id: string) =>
    servedSet.has(id) ? score - Math.abs(score) * 0.65 : score;
  if (buildBatch) {
    let seeds = initialSeeds;
    if (!focused) {
      seeds = [];
    }
    if (level === 1) {
      seeds = relatedSeeds;
    } else if (level === 2) {
      seeds = [];
    }
    const { rawQuery } = await import("@asm/db");
    const retrieve = (terms: string[]) =>
      nativeCandidateIds({
        preparationScope: preparation?.key,
        anchor: candidateAnchor,
        continuation:
          query.get("refresh") === "1" ||
          Boolean(cursor) ||
          candidateOffset > 0 ||
          level > 0 ||
          terms !== seeds,
        explicit: context.preferences.showExplicitContent,
        gust: contentKind === "gust",
        mode,
        notBefore: candidateNotBefore,
        offset: candidateOffset,
        seeds: terms,
        served,
        signal: request.signal,
      });
    const [relevant, exploration, guestCurated] = await Promise.all([
      level === 1 && seeds.length === 0
        ? Promise.resolve({ rows: [] as { id: string }[] })
        : retrieve(seeds),
      !seeds.length ||
      (!exploring && context.selected.interests.length) ||
      !focused ||
      level > 0
        ? Promise.resolve({ rows: [] })
        : rawQuery<{ id: string }>(
            networkSql.pagedCandidates,
            [
              [],
              context.preferences.showExplicitContent,
              mode,
              contentKind === "gust",
              candidateOffset,
              candidateAnchor,
              served,
              candidateNotBefore,
            ],
            { id: "pg/text@1" }
          ),
      !homePostFeed &&
      !userId &&
      mode !== "latest" &&
      level === 0 &&
      candidateOffset === 0
        ? rawQuery<{ id: string }>(
            networkSql.candidates,
            [
              [],
              context.preferences.showExplicitContent,
              "trending",
              contentKind === "gust",
            ],
            { id: "pg/text@1" }
          )
        : Promise.resolve({ rows: [] as { id: string }[] }),
    ]);
    moreCandidates =
      relevant.rows.length === 180 || exploration.rows.length === 180;
    const includeSocial = level === 0 && candidateOffset === 0;
    // Once the exact window is exhausted, fill a sparse head before publishing it.
    // Advancing the snapshot here keeps the next offset in the related pool.
    if (
      level === 0 &&
      maximumLevel === 1 &&
      !moreCandidates &&
      !candidateOffset &&
      relevant.rows.length < pageSize &&
      relatedSeeds.length
    ) {
      const extra = await retrieve(relatedSeeds).catch((error: unknown) => {
        request.signal.throwIfAborted();
        if (!relevant.rows.length) {
          throw error;
        }
        return null;
      });
      if (extra) {
        level = 1;
        moreCandidates = extra.rows.length === 180;
        relevant.rows = [...relevant.rows, ...extra.rows];
      }
    }
    if (maximumLevel === 1 && !relatedSeeds.length) {
      maximumLevel = 0;
    }
    ids = [
      ...new Set([
        ...guestCurated.rows.map((row) => row.id),
        ...relevant.rows.map((row) => row.id),
        ...exploration.rows.slice(0, 60).map((row) => row.id),
        ...(includeSocial ? social.native.map((entry) => entry.id) : []),
      ]),
    ].filter((id) => !seen.includes(id));
  }
  stopRetrieval();
  const stopHydration = timing.start("hydration");
  const visibility = communityVisibilityWhere(userId);
  const [subscriptions, blocked, hidden] = await Promise.all([
    userId ? getSubscribedCommunityIds(userId) : Promise.resolve([]),
    userId
      ? prisma.orm.public.Blocks.select("blockerId", "blockedId")
          .where((block) =>
            or(block.blockerId.eq(userId), block.blockedId.eq(userId))
          )
          .all()
      : Promise.resolve([]),
    userId ? getNotInterestedPostIds(userId) : Promise.resolve([]),
  ]);
  const blockedIds = blocked.map((block) =>
    block.blockerId === userId ? block.blockedId : block.blockerId
  );
  const rows = ids.length
    ? await getPostDataQuery(prisma.orm, userId)
        .where((post) =>
          and(
            post.id.in(ids),
            post.isGust.eq(contentKind === "gust"),
            ...(contentKind === "gust"
              ? [
                  post.rootPostId.isNull(),
                  post.postMedias.some((media) => media._type.eq("VIDEO")),
                ]
              : []),
            post.moderated.eq(false),
            post.createdAt.gte(notBefore),
            // A banned author's content is removed everywhere else in the app;
            // a feed that still ranks it is a moderation hole, not a preference.
            post.user.some((author) => author.banned.eq(false)),
            // Ranked discovery excludes self; explicit native browsing and Latest include the reader's posts.
            ...(userId && mode !== "latest" && focused
              ? [post.userId.neq(userId)]
              : []),
            visibility(post),
            // Membership grants access on its own: a reader who joined a PRIVATE
            // community without also subscribing is still a member, and the
            // visibility filter above already proves they may read it.
            or(
              post.communityId.isNull(),
              post.communityId.in(subscriptions),
              post.community.some((community) =>
                community.communityMembers.some((member) =>
                  and(member.status.eq("ACTIVE"), member.userId.eq(userId))
                )
              )
            ),
            ...(context.preferences.showExplicitContent
              ? []
              : [post.explicitContent.eq(false)]),
            ...(blockedIds.length ? [post.userId.notIn(blockedIds)] : []),
            ...(hidden.length ? [post.id.notIn(hidden)] : [])
          )
        )
        .all()
    : [];
  stopHydration();
  const stopFiltering = timing.start("filtering");
  const mapped = rows.map(mapPostData);
  const policy = await promotionPolicy(mapped, userId);
  const relatedIds = new Set<string>();
  function matchesInterests(post: PostData) {
    if (
      !focused ||
      !context.selected.interests.length ||
      postNetworkInterestScore(
        post,
        context.selected.interests,
        context.topicScope
      ) > 0
    ) {
      return true;
    }
    if (
      level !== 1 ||
      !relatedSeeds.length ||
      postNetworkInterestScore(post, relatedSeeds) <= 0
    ) {
      return false;
    }
    relatedIds.add(post.id);
    return true;
  }
  let posts = mapped
    .filter((post) =>
      mode === "trending"
        ? isTrendingPost(post)
        : // Cold start means no persona to personalise with, not "only the hot
          // list": a stored positive aura is enough proof of quality there.
          !focused ||
          !coldStart ||
          isGuestQualityPost(post) ||
          socialById.has(post.id)
    )
    .filter(
      (post) =>
        !policy.suppressed.has(post.id) &&
        !isFeedPromotion(post) &&
        networkLanguageMatches(
          post.content,
          [],
          context.preferences.contentLanguages ?? [context.preferences.language]
        ) &&
        networkPostAllowed(post, context.preferences, context.topicScope) &&
        matchesInterests(post)
    );
  stopFiltering();
  if (buildBatch) {
    const rankedViewCounts =
      !userId && posts.length
        ? await prisma.orm.public.Posts.select("id", "rankedViewCount")
            .where((post) => post.id.in(posts.map(({ id }) => id)))
            .all()
        : [];
    const rankedViewsByPost = new Map(
      rankedViewCounts.map((post) => [post.id, post.rankedViewCount])
    );
    const stopInference = timing.start("inference");
    const inferredTopics = await nativeFeatures(posts);
    stopInference();
    const stopRanking = timing.start("ranking");
    const followedAuthorIds = new Set(social.followedIds);
    const rankedAt = Date.parse(anchor);
    const freshSince = rankedAt - 6 * 3_600_000;
    const enriched = posts.map((post) => {
      const topics = inferredTopics.get(post.id) ?? [];
      let fit: number;
      if (relatedIds.has(post.id)) {
        fit = postNetworkInterestScore(post, relatedSeeds);
      } else if (exploring) {
        fit = postNetworkInterestScore(post, neighboringTopics);
      } else if (context.selected.interests.length) {
        fit = postNetworkInterestScore(
          post,
          context.selected.interests,
          context.topicScope
        );
      } else {
        fit = networkTopicAffinity(post.content, topics, context.profile);
      }
      const candidate = {
        aura: post.aura,
        authorId: post.userId,
        bookmarkCount: post._count.bookmarks,
        commentCount: post._count.comments,
        createdAt: post.createdAt,
        embedding: post.embedding ? [...post.embedding] : undefined,
        embeddingModel: post.embeddingModel,
        hasImage: post.attachments.some((media) => media.type === "IMAGE"),
        hasVideo: post.attachments.some((media) => media.type === "VIDEO"),
        id: post.id,
        semanticTags: topics,
        tags: topics,
      };
      const region =
        context.preferences.region === "auto"
          ? (query.get("locale")?.split("-")[1] ?? "")
          : context.preferences.region;
      const geographicAffinity = networkRegionalAffinity(
        post.content,
        topics,
        region,
        context.preferences.contentLanguages?.[0] ??
          (context.preferences.language === "all" ||
          context.preferences.language === "auto"
            ? "en"
            : context.preferences.language)
      );
      const prepared =
        mode === "personalized"
          ? prepareCandidate(candidate, context.profile, {
              authorVisibilityWeight: computeVisibilityWeight(post.user.aura),
              followedAuthorIds,
              geographicAffinity,
              socialProofAffinity: socialById.get(post.id)?.weight,
            })
          : undefined;
      const trend = Math.log1p(Math.max(0, post.trendingScore));
      let mediaBoost = 0;
      if (candidate.hasVideo) {
        mediaBoost = 4;
      } else if (candidate.hasImage) {
        mediaBoost = 2;
      }
      const auraBoost =
        post.aura > 0 ? Math.min(6, Math.log10(post.aura + 1) * 2) : 0;
      const guestQualityBoost = userId
        ? 0
        : trend * 6 +
          Math.log1p(rankedViewsByPost.get(post.id) ?? 0) * 1.5 +
          mediaBoost +
          auraBoost;
      const scale = exploring ? 0.35 : 1;
      const demotion = policy.demoted.has(post.id) ? 15 : 0;
      // Recompute from hydrated counts at the snapshot anchor. The seven-day
      // aggregate flush stops aging archived rows, so it is only a retrieval hint.
      const momentum: NativeMomentum | undefined =
        mode === "trending"
          ? [
              Math.min(
                2232,
                Math.max(0, (rankedAt - post.createdAt.getTime()) / 3_600_000)
              ),
              post._count.vote,
              post._count.bookmarks,
              post._count.comments,
              post._count.responses,
              Math.min(
                1,
                Math.max(
                  0,
                  0.7 * (1 - Math.exp(-fit / 2)) +
                    geographicAffinity * 0.1 +
                    (socialById.get(post.id)?.weight ?? 0) * 0.2
                )
              ),
              servedSet.has(post.id) ? 0.65 : 0,
              demotion,
            ]
          : undefined;
      const native = [
        scale,
        fit,
        guestQualityBoost,
        servedSet.has(post.id) ? 0.65 : 0,
        demotion,
      ] as const;
      return {
        features: prepared?.features,
        momentum,
        native,
        authorId: post.userId,
        fit,
        sourceMask:
          process.env.ASM_FEED_MIX === "1" && mode === "personalized"
            ? (fit > 0 ? 1 : 0) +
              (followedAuthorIds.has(post.userId) ? 2 : 0) +
              (post.createdAt.getTime() >= freshSince ? 4 : 0) +
              (trend > 0 ? 8 : 0) +
              ((socialById.get(post.id)?.weight ?? 0) > 0 ? 16 : 0) +
              (fit <= 0 && topics.length ? 32 : 0) +
              (fit <= 0 && !followedAuthorIds.has(post.userId) ? 64 : 0)
            : undefined,
        id: post.id,
        mediaKeys: post.attachments.map((media) => media.id),
        post,
        get score() {
          if (momentum) {
            return nativeMomentumScore(momentum);
          }
          return (
            servedPenalty(
              (prepared?.score ?? 0) * scale + fit * 20 + guestQualityBoost,
              post.id
            ) - demotion
          );
        },
        semanticTags: topics,
      };
    });
    const sendFeatures =
      mode === "personalized" && process.env.ASM_NATIVE_SCORING === "1";
    const deduplicate = () =>
      uniqueFeedContent(
        enriched,
        (item) => item.post.content,
        (item) =>
          JSON.stringify([
            item.post.parentPostId,
            item.post.externalParentId,
            item.post.communityId,
            item.post.attachments.map((media) => media.id),
          ])
      );
    // An exact duplicate needs a local winner before its text is discarded.
    // Otherwise Rust can order the numeric rows without a local score sort.
    let eligible = enriched;
    if (
      (!sendFeatures && mode !== "trending") ||
      deduplicate().length !== enriched.length
    ) {
      enriched.sort(
        (a, b) =>
          (mode === "latest" ? 0 : b.score - a.score) ||
          b.post.createdAt.getTime() - a.post.createdAt.getTime() ||
          b.post.id.localeCompare(a.post.id)
      );
      eligible = deduplicate();
    }
    // Rank the whole pool once. Ranking a page at a time reset the author and
    // topic caps on every call, so a dominant author could hold their full share
    // of slot 1..20, then again of 21..40, indefinitely.
    const orderedPool =
      mode === "latest"
        ? eligible
        : await scheduleRanking(
            eligible.map((item) => ({
              post: item,
              momentum: item.momentum,
              features: sendFeatures ? item.features : undefined,
              native: sendFeatures ? item.native : undefined,
              get score() {
                return item.score;
              },
              sourceMask: item.sourceMask,
            })),
            {
              // Guests keep the stricter mix: no follow graph exists to explain
              // a repeated author, so an unfamiliar reader sees more variety.
              maxConsecutivePerAuthor: userId && mode !== "trending" ? 2 : 1,
              maxSingleAuthorShare: userId && mode !== "trending" ? 0.3 : 0.15,
              maxSingleTopicShare: userId ? 0.6 : 0.35,
              pageSize: mode === "trending" ? pageSize : eligible.length,
            },
            undefined,
            Boolean(preparation),
            userId || undefined
          );
    ids = orderedPool.map((item) => item.id);
    if (exploring) {
      const related = new Set(
        enriched.filter((item) => item.fit > 0).map((item) => item.id)
      );
      ids = diversifyExploreCandidates(ids, (id) => related.has(id));
    }
    // Preserve ranking within each group while avoiding the other surface's latest page.
    if (recentPeerIds.size) {
      ids = [
        ...ids.filter((id) => !recentPeerIds.has(id)),
        ...ids.filter((id) => recentPeerIds.has(id)),
      ];
    }
    ids = ids.slice(0, 400);
    if (mode !== "latest") {
      const contents = new Map(
        eligible.map((item) => [item.id, item.post.content])
      );
      ids = spaceRepeatedPrompts(ids, (id) => contents.get(id) ?? "");
    }
    if (relatedIds.size) {
      ids.sort((a, b) => Number(relatedIds.has(a)) - Number(relatedIds.has(b)));
    }
    stopRanking();
    canContinue = await redis
      .set(
        `rec:network-feed:v1:${generation}`,
        JSON.stringify({
          anchor,
          candidateOffset,
          ids,
          initialSeeds,
          level,
          maximumLevel,
          moreCandidates,
          served,
          scope,
          seen,
        }),
        "EX",
        NETWORK_FEED_TTL_SECONDS
      )
      .then(() => true)
      .catch(() => false);
  }
  if (preparation) {
    if (!canContinue || !ids.length) {
      return new Response(null, { status: 202 });
    }
    const published = await redis.eval(
      `
    if redis.call('GET',KEYS[1])~=ARGV[1] then return 0 end
    redis.call('SET',KEYS[2],ARGV[2],'EX',30)
 redis.call('EXPIRE',KEYS[1],5)
    return 1`,
      2,
      `${preparation.key}:lease`,
      preparation.key,
      preparation.owner,
      generation
    );
    return new Response(null, { status: published === 1 ? 204 : 202 });
  }
  const byId = new Map(posts.map((post) => [post.id, post]));
  const ordered: PostData[] = [];
  let consumed = offset;
  while (consumed < ids.length && ordered.length < pageSize) {
    const id = ids[consumed];
    consumed += 1;
    const post = id ? byId.get(id) : undefined;
    if (post) {
      ordered.push(post);
    }
  }
  posts = await timing.measure("hydration", () => hydrateViewCounts(ordered));
  const stopFeatures = timing.start("features");
  const observedTopics = userId ? await nativeFeatures(posts) : null;
  // Use the consumed snapshot slot even when earlier candidates failed hydration.
  const slots = new Map(ids.map((id, index) => [id, index]));
  const speculative = nativePrefetch(query);
  const observed = await Promise.all(
    posts.map(async (post) => {
      const position = slots.get(post.id);
      return {
        ...feedPostView(post),
        ...(level === 2 || relatedIds.has(post.id)
          ? {
              discoveryContext: {
                interests: context.selected.interests,
                level,
              },
            }
          : {}),
        recommendationSources: socialById.get(post.id)?.sources,
        ...(userId
          ? {
              networkRecommendationToken: await signNetworkObservation(userId, {
                ...(speculative ? { historySurface: servedFeed } : {}),
                authorId: post.userId,
                decision:
                  position === undefined
                    ? undefined
                    : {
                        policy: "native-v15",
                        contentKind,
                        mode,
                        surface: exploring ? "explore" : "home",
                        position,
                        revisionAt: (post.editedAt ?? post.createdAt).getTime(),
                      },
                hasImage: post.attachments.some(
                  (media) => media.type === "IMAGE"
                ),
                hasVideo: post.attachments.some(
                  (media) => media.type === "VIDEO"
                ),
                postId: post.id,
                profileId: context.selected.id,
                publicContent:
                  post.communityId === null && !post.explicitContent,
                revision: context.revision,
                source: "asm",
                topics: observedTopics?.get(post.id) ?? [],
              }),
            }
          : {}),
      };
    })
  );
  stopFeatures();
  // Remember this page so the next head starts past it instead of replaying it.
  if (!speculative) {
    await recordServedIds(
      userId,
      servedFeed,
      observed.map((post) => post.id)
    );
  }
  const stopSerialization = timing.start("serialization");
  const authority = await readFeedAuthority();
  const nextCursor =
    canContinue &&
    (consumed < ids.length ||
      moreCandidates ||
      (mode !== "latest" && level < maximumLevel))
      ? `nf1.${generation}.${consumed}`
      : null;
  const published = observed.map(
    (post) => new Date(post.createdAt).getTime() || 0
  );
  reportFeedServing({
    page: { head: !cursor, exhausted: !nextCursor, published },
    items: observed.length,
    matches: context.selected.interests.length
      ? observed.filter(
          (post) =>
            postNetworkInterestScore(
              post,
              context.selected.interests,
              context.topicScope
            ) > 0
        ).length
      : undefined,
    mode,
    nativePublishedAt: authority.nativePublishedAt,
    newestAt: Math.max(0, ...published),
    reason: observed.length ? undefined : "no_eligible_matches",
    source: "asm",
  });
  const response = Response.json(
    {
      nextCursor,
      posts: observed,
    },
    { headers: { "cache-control": "private, no-store", vary: "Cookie" } }
  );
  stopSerialization();
  return response;
}
