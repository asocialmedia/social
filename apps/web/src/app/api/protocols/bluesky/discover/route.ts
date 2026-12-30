import {
  hiddenExternalTargets,
  scheduledPermutation,
  registerFeedActivity,
  promotionPolicy,
  externalPostStates,
  topicFeatures,
  cacheRedis,
  networkLanguageMatches,
  recordSharedTopicRelations,
  redis,
  filterExternalMediaSafety,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import { externalPostTopics } from "@asm/protocols/contracts";
// Watch registration is best-effort after the viewer's page has completed.
// oxlint-disable promise/prefer-await-to-then
import {
  abortable,
  isFeedPromotion,
  readsAdvisories,
  blueskyLabelDecision,
  discoveryContentSchema,
  discoveryModeSchema,
  splitMixedCursor,
  discoveryLocaleSchema,
  filterExternalRecommendations,
  DISCOVERY_WATCH_CHANNEL,
  isDiscoveryColdStart,
  discoveryContextGap,
  isExternalTrendingPost,
  hasEstablishedEngagement,
  isFreshDiscoveryTimestamp,
  feedHistoryStart,
} from "@asm/protocols/discovery";
import type { FeedSourceStatus } from "@asm/protocols/discovery";
import { metrics } from "@opentelemetry/api";
import { after } from "next/server";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import { getWebLogger } from "@/lib/otel";
import {
  externalNetworkPostRecommended,
  externalNetworkInterestScore,
} from "@/lib/posts/network-content-policy";
import { spaceRepeatedPrompts } from "@/lib/posts/unique-feed-content";
import {
  readCaptionCatalog,
  restoreCaptions,
} from "@/lib/protocols/caption-catalog";
import { selectCaptionEvidence } from "@/lib/protocols/caption-evidence";
import { blueskyMediaIsExplicit } from "@/lib/protocols/content-labels";
import {
  cachedDiscoveryHead,
  discoveryCacheKey,
  saveDiscoveryHead,
} from "@/lib/protocols/discovery-cache";
import { explorationMode } from "@/lib/protocols/exploration";
import { readExternalFeedback } from "@/lib/protocols/feedback";
import { followedExternalRecommendations } from "@/lib/protocols/follow-recommendations";
import {
  consumeProtocolBudget,
  ProtocolGatewayError,
  protocolRoute,
} from "@/lib/protocols/gateway";
import { mastodonWindow } from "@/lib/protocols/mastodon-candidates";
import {
  discoveryActivity,
  focusedDiscoveryTopics,
  preparedDiscovery,
} from "@/lib/protocols/prepared-discovery";
import { concurrentPublicRead } from "@/lib/protocols/public-read";
import {
  boundDiscoveryPage,
  diversifyDiscoverySources,
  isRelatedFeedPost,
  explorationBudget,
  localDiscoveryTopics,
  locallyRejectedTopics,
  relatedFeedTopics,
  scheduleExternalForViewer,
} from "@/lib/protocols/recommendations";
import { semanticMatches } from "@/lib/protocols/semantic-retrieval";
import { readBlueskyDiscovery } from "@/lib/protocols/service";
import {
  readTrendGrowth,
  recordTrendGrowth,
} from "@/lib/protocols/trend-growth";
import { discoveryMetadata } from "@/lib/recommendations/discovery-metadata";
import { discoveryTrial } from "@/lib/recommendations/discovery-trial";
import { exploreTopics } from "@/lib/recommendations/explore-topics";
import { externalServingReports } from "@/lib/recommendations/external-serving";
import {
  readFeedAuthority,
  reportFeedServing,
} from "@/lib/recommendations/feed-authority";
import { feedTiming } from "@/lib/recommendations/feed-timing";
import { diversifyExploreCandidates } from "@/lib/recommendations/mix-explore";
import {
  networkFeedContext,
  networkRegionalLocale,
} from "@/lib/recommendations/network-context";
import { signNetworkObservation } from "@/lib/recommendations/network-observation";
import {
  readServedIds,
  recordServedIds,
} from "@/lib/recommendations/served-set";
import { socialExternalRecommendations } from "@/lib/recommendations/social-external";

// A paired nil UUID resumes a revision-fenced Mastodon tail after Bluesky is exhausted.
const federatedTail = "00000000-0000-0000-0000-000000000000";

// This reserved UUID pairs with a viewer-scoped window, never an upstream request.
const primaryOverflow = "ffffffff-ffff-4fff-bfff-ffffffffffff";

function hasVideo(post: ExternalPost) {
  return post.media.some((asset) => asset.type === "video");
}

function countMastodonVideos(posts: readonly ExternalPost[]) {
  return posts.filter((post) => post.source === "mastodon" && hasVideo(post))
    .length;
}

const publicHead =
  concurrentPublicRead<Awaited<ReturnType<typeof readBlueskyDiscovery>>>();
const cachedHead =
  concurrentPublicRead<Awaited<ReturnType<typeof cachedDiscoveryHead>>>();

const funnel = metrics
  .getMeter("asm-web")
  .createCounter("asm.feed.discovery.candidates");

export function GET(request: Request) {
  return protocolRoute(request, "discovery", async (id) => {
    const timing = feedTiming(request);
    const query = new URL(request.url).searchParams;
    const mode = discoveryModeSchema.safeParse(query.get("mode") ?? "latest");
    const content = discoveryContentSchema.safeParse(
      query.get("content") ?? "all"
    );
    if (!content.success) {
      throw new ProtocolGatewayError(400, "invalid_content");
    }
    const rawCursor = query.get("cursor") ?? undefined;
    const windowId = query.get("window");
    const continuation =
      windowId === null ? rawCursor : `${rawCursor}.${windowId}`;
    const parts =
      continuation &&
      query.get("mixed") === "1" &&
      query.get("federated") === "1"
        ? splitMixedCursor(continuation)
        : undefined;
    const cursor = parts?.[0] ?? continuation;
    const locale = discoveryLocaleSchema.safeParse(query.get("locale") ?? "en");
    if (!locale.success) {
      throw new ProtocolGatewayError(400, "invalid_locale");
    }
    if (!mode.success || (cursor && !z.uuid().safeParse(cursor).success)) {
      throw new ProtocolGatewayError(400, "invalid_query");
    }
    const session = await timing.measure("auth", () => getSessionFromApi());
    if (session?.user.id) {
      await consumeProtocolBudget(session.user.id, "read", true);
    }
    const network = await timing.measure("features", () =>
      networkFeedContext(session?.user.id, query.get("profile") ?? undefined)
    );
    const { profile } = network;
    const coldStart = isDiscoveryColdStart(
      network.selected.interests,
      profile,
      "persona" in network ? network.persona.signalCount : 0
    );
    const exploring = query.get("surface") === "explore";
    const exploreSeeds = exploreTopics(
      profile,
      network.selected.interests,
      network.preferences.avoidedTopics,
      network.topicScope
    );
    const level = z.coerce
      .number()
      .int()
      .min(0)
      .max(2)
      .safeParse(query.get("level") ?? 0);
    const topicPage = z.coerce
      .number()
      .int()
      .min(0)
      .max(15)
      .safeParse(query.get("topicPage") ?? 0);
    if (
      !level.success ||
      !topicPage.success ||
      (mode.data === "latest" && level.data > 0)
    ) {
      throw new ProtocolGatewayError(400, "invalid_discovery_level");
    }
    const neighbors = relatedFeedTopics(network);
    if (level.data === 2 && network.selected.interests.length) {
      throw new ProtocolGatewayError(400, "invalid_discovery_level");
    }
    const includeExplicit = Boolean(
      session?.user.id && network.preferences.showExplicitContent
    );
    const advisory = Boolean(
      session?.user.id && readsAdvisories(network.preferences.blueskyLabels)
    );
    const focusedTopics = focusedDiscoveryTopics(network);
    // Retrieve inside the same eligibility gate; unrelated sibling pools were discarded after expensive reads.
    let topics = focusedTopics;
    if (level.data === 1) {
      topics = neighbors.slice(topicPage.data * 5, topicPage.data * 5 + 5);
      if (!topics.length) {
        return Response.json({
          cursor: null,
          discoveryLevel: 1,
          items: [],
          moreRelatedTopics: false,
          partial: false,
        });
      }
    } else if (level.data === 2) {
      topics = [];
    }
    const mixed = query.get("mixed") === "1";
    const mastodonOnly = query.get("source") === "mastodon";
    const federated =
      process.env.ASM_MASTODON_READS !== "0" &&
      mixed &&
      query.get("federated") === "1" &&
      level.data === 0;
    const resumeTail = federated && parts?.[0] === federatedTail;
    const resumePrimary = parts?.[0] === primaryOverflow;
    const clips = query.get("clips") === "1";
    const skipPrimary = mastodonOnly || resumeTail || resumePrimary;
    if (mastodonOnly && !federated) {
      return Response.json({ items: [], cursor: null, partial: false });
    }
    void redis
      .publish(
        DISCOVERY_WATCH_CHANNEL,
        JSON.stringify({
          ...(federated ? { federated: true, mastodonOnly } : {}),
          content: content.data,
          explicit: includeExplicit,
          locale: locale.data,
          mode: mode.data,
          topics,
        })
      )
      .catch(() => {
        // Foreground reads remain usable if watch registration is unavailable.
      });
    if (
      !mastodonOnly &&
      level.data === 0 &&
      mode.data !== "latest" &&
      neighbors.length
    ) {
      void redis
        .publish(
          DISCOVERY_WATCH_CHANNEL,
          JSON.stringify({
            content: content.data,
            explicit: includeExplicit,
            locale: locale.data,
            mode: mode.data,
            topics: neighbors.slice(0, 5),
          })
        )
        .catch(() => {
          // Replenish related inventory before the reader reaches a sparse continuation.
        });
    }
    // A mixed window can resume unserved primary rows. Keep its larger
    // inventory shortlist isolated from guests and legacy client heads.
    const expanded = Boolean(
      session?.user.id &&
      federated &&
      !skipPrimary &&
      !cursor &&
      !exploring &&
      mode.data !== "latest" &&
      level.data === 0
    );
    const baseCacheKey =
      discoveryCacheKey(
        mode.data,
        locale.data,
        topics,
        includeExplicit,
        content.data
      ) + (advisory ? ":advisory" : "");
    const cacheKey = expanded ? `${baseCacheKey}:expanded` : baseCacheKey;
    const authority = await readFeedAuthority();
    let sourceStatus = mixed && !skipPrimary ? authority.bluesky : undefined;
    const refresh = query.get("refresh") === "1";
    const prefetch = query.get("prefetch") === "1" && !cursor;
    const active =
      !advisory &&
      !mastodonOnly &&
      session?.user.id &&
      mode.data !== "latest" &&
      !exploring &&
      level.data === 0 &&
      !cursor &&
      !refresh &&
      process.env.ASM_FEED_REFRESH === "1" &&
      process.env.ASM_SCHEDULER_URL &&
      process.env.ASM_SCHEDULER_TOKEN
        ? discoveryActivity(
            session.user.id,
            network,
            locale.data,
            content.data,
            mode.data,
            federated
          )
        : undefined;
    if (active) {
      after(async () => {
        await registerFeedActivity(active, network.selected.interests).catch(
          () => false
        );
      });
    }
    const prepared = active
      ? await timing.measure("cache", () => preparedDiscovery(active, network))
      : null;
    const cached =
      prepared ??
      (cursor || mastodonOnly
        ? null
        : await timing.measure("cache", () =>
            cachedHead(cacheKey, request.signal, () =>
              cachedDiscoveryHead(cacheKey, includeExplicit, advisory)
            )
          ));
    const deferredPage = () => ({
      cursor: null,
      items: [],
      partial: false,
      sourceStatus,
    });
    const read = async (signal: AbortSignal, inventoryOnly = false) => {
      const startedAt = Date.now();
      const policyArguments: [boolean?, boolean?, boolean?] = inventoryOnly
        ? [true]
        : [];
      if (expanded) {
        policyArguments[0] = inventoryOnly;
        policyArguments[1] = false;
        policyArguments[2] = true;
      }
      if (advisory) {
        policyArguments[0] = inventoryOnly;
        policyArguments[1] = true;
      }
      const page = await timing.measure("retrieval", () =>
        readBlueskyDiscovery(
          mode.data,
          cursor,
          signal,
          id,
          locale.data,
          topics,
          includeExplicit,
          content.data,
          ...policyArguments
        )
      );
      if (!cursor) {
        signal.throwIfAborted();
        await abortable(
          saveDiscoveryHead(cacheKey, page, startedAt),
          AbortSignal.timeout(150)
        ).catch(() => {
          // A failed shared cache write does not discard a successful live read.
        });
      }
      return page;
    };
    const foreground = (signal: AbortSignal, inventoryOnly = false) =>
      cursor || refresh || !mixed
        ? read(signal, inventoryOnly)
        : publicHead(
            `${cacheKey}:${inventoryOnly ? "inventory" : "live"}`,
            signal,
            (sharedSignal) => read(sharedSignal, inventoryOnly)
          );
    const warmHead = () => {
      after(async () => {
        const lockKey = `${cacheKey}:refresh`;
        const owner = crypto.randomUUID();
        if ((await redis.set(lockKey, owner, "EX", 20, "NX")) !== "OK") {
          return;
        }
        try {
          await read(AbortSignal.timeout(15_000));
        } catch {
          // Keep the usable head through a temporary upstream outage.
        } finally {
          await redis.eval(
            "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0",
            1,
            lockKey,
            owner
          );
        }
      });
    };
    const readForViewer = async () => {
      if (prepared && !sourceStatus) {
        return prepared.page;
      }
      if (sourceStatus) {
        const signal = AbortSignal.any([
          request.signal,
          AbortSignal.timeout(650),
        ]);
        const inventory = await abortable(
          foreground(signal, true),
          signal
        ).catch(() => null);
        if (inventory?.items.length) {
          sourceStatus = undefined;
          return inventory;
        }
        return cached
          ? { ...cached.page, cursor: null, sourceStatus }
          : deferredPage();
      }
      if (cached && !refresh && Date.now() - cached.at < 20_000) {
        return cached.page;
      }
      const deadline = mixed ? AbortSignal.timeout(2500) : undefined;
      const signal = deadline
        ? AbortSignal.any([request.signal, deadline])
        : request.signal;
      try {
        return await abortable(foreground(signal), signal);
      } catch (error) {
        if (
          !mixed ||
          request.signal.aborted ||
          (error instanceof ProtocolGatewayError &&
            error.status < 500 &&
            error.status !== 429)
        ) {
          throw error;
        }
        if (deadline?.aborted && !cursor) {
          warmHead();
        }
        const status: FeedSourceStatus = {
          reason:
            error instanceof ProtocolGatewayError && error.status === 429
              ? "rate_limited"
              : "upstream_unavailable",
          retryAt:
            Date.now() +
            Math.max(
              deadline?.aborted && !cursor ? 3 : 15,
              error instanceof ProtocolGatewayError ? error.retryAfter : 0
            ) *
              1000,
        };
        sourceStatus = status;
        return cached
          ? { ...cached.page, cursor: null, sourceStatus }
          : deferredPage();
      }
    };
    const includeSocialCandidates =
      mode.data === "personalized" &&
      level.data === 0 &&
      !cursor &&
      !exploring &&
      !sourceStatus;
    const graphPolicy = {
      includeExplicit,
      labels: network.preferences.blueskyLabels,
      revision: String(network.revision),
    };
    const graphSignal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(180),
    ]);
    const viewer = session?.user.id;
    const historySurface = `bluesky:${exploring ? "explore" : "home"}:${content.data}:${network.selected.id}`;
    const rankedViewer = mode.data !== "latest" && viewer;
    const servedSurface =
      mode.data === "personalized"
        ? historySurface
        : `${historySurface}:${mode.data}`;
    const peerSurface =
      mode.data === "trending" ? historySurface : `${historySurface}:trending`;
    const adjacentMode = mode.data === "trending" ? "trending" : "personalized";
    // Only inventory reads may expand using aggregated public evidence.
    const breadth = explorationMode(network.selected);
    const catalog =
      rankedViewer &&
      !skipPrimary &&
      !exploring &&
      !cursor &&
      !sourceStatus &&
      level.data === 0 &&
      network.selected.interests.length
        ? await readCaptionCatalog()
        : null;
    const captionEvidence = selectCaptionEvidence(
      catalog,
      network.selected.interests,
      content.data === "video"
    );
    const localTopics = localDiscoveryTopics(
      network,
      neighbors,
      network.selected.interests,
      captionEvidence.related
    );
    const adjacentTopics = localTopics.slice(0, 5);
    let adjacentRead = "skipped";
    let adjacentReceived = 0;
    const readAdjacent = async () => {
      if (
        !rankedViewer ||
        level.data !== 0 ||
        cursor ||
        exploring ||
        sourceStatus ||
        !adjacentTopics.length
      ) {
        return [];
      }
      const signal = AbortSignal.any([
        request.signal,
        AbortSignal.timeout(300),
      ]);
      const key = discoveryCacheKey(
        adjacentMode,
        locale.data,
        adjacentTopics,
        includeExplicit,
        content.data
      );
      const cachedAdjacent = prepared?.related.length
        ? { page: { items: prepared.related } }
        : await cachedDiscoveryHead(key, includeExplicit);
      signal.throwIfAborted();
      const adjacentStarted = Date.now();
      const adjacent =
        cachedAdjacent?.page ??
        (await abortable(
          readBlueskyDiscovery(
            adjacentMode,
            undefined,
            signal,
            crypto.randomUUID(),
            locale.data,
            adjacentTopics,
            includeExplicit,
            content.data,
            true
          ),
          signal
        ));
      adjacentRead = cachedAdjacent ? "cache" : "inventory";
      adjacentReceived = adjacent.items.length;
      if (!cachedAdjacent && adjacent.items.length) {
        after(async () => {
          await saveDiscoveryHead(key, adjacent, adjacentStarted).catch(
            () => null
          );
        });
      }
      const terms = prepared?.related.length
        ? localTopics.slice(0, 15)
        : adjacentTopics;
      return adjacent.items
        .filter((post) => isRelatedFeedPost(post, network, terms, neighbors))
        .slice(0, 20);
    };
    const window = federated
      ? mastodonWindow(
          [
            viewer ?? "guest",
            network.selected.id,
            network.revision,
            locale.data,
            mode.data,
            includeExplicit,
            exploring,
            mastodonOnly,
            content.data,
            topics,
          ],
          redis
        )
      : undefined;
    // Preserve the original read time across every split so a withdrawal or
    // expiry always invalidates the remainder, including on a repeated cursor.
    let primaryReadAt = Date.now();
    const readPrimary = async () => {
      if (!resumePrimary) {
        const primary = skipPrimary ? deferredPage() : await readForViewer();
        if (cached && primary === cached.page) {
          primaryReadAt = cached.at;
        }
        return primary;
      }
      if (
        !window ||
        mastodonOnly ||
        !continuation ||
        (mode.data !== "latest" && !viewer)
      ) {
        throw new ProtocolGatewayError(410, "expired_cursor");
      }
      const saved = await cachedDiscoveryHead(
        window.primaryKey(continuation, clips),
        includeExplicit,
        advisory
      );
      if (!saved) {
        throw new ProtocolGatewayError(410, "expired_cursor");
      }
      primaryReadAt = saved.at;
      return saved.page;
    };
    const [
      linked,
      page,
      excluded,
      social,
      followed,
      history,
      peerHistory,
      mastodon,
      captions,
    ] = await Promise.all([
      skipPrimary
        ? []
        : readAdjacent().catch(() => {
            adjacentRead = "deferred";
            return [];
          }),
      readPrimary(),
      viewer
        ? readExternalFeedback(viewer)
        : Promise.resolve(new Set<string>()),
      viewer && !skipPrimary && !sourceStatus && mode.data !== "latest"
        ? timing.measure("graph", () =>
            abortable(
              socialExternalRecommendations(
                viewer,
                includeSocialCandidates,
                graphSignal,
                id,
                graphPolicy
              ),
              graphSignal
            ).catch(() => null)
          )
        : null,
      viewer && !skipPrimary && !sourceStatus && mode.data !== "latest"
        ? timing.measure("following", () =>
            abortable(
              followedExternalRecommendations(
                viewer,
                includeSocialCandidates,
                graphSignal,
                id,
                graphPolicy
              ),
              graphSignal
            ).catch(() => null)
          )
        : null,
      rankedViewer && !cursor
        ? readServedIds(rankedViewer, servedSurface, 200)
        : [],
      rankedViewer && !cursor && !exploring && !mastodonOnly && level.data === 0
        ? readServedIds(rankedViewer, peerSurface, 80)
        : [],
      window?.read(continuation, request.signal, prepared?.federated) ?? [],
      breadth === "focused" || !captionEvidence.candidates.length
        ? []
        : restoreCaptions(
            captionEvidence.candidates,
            includeExplicit,
            AbortSignal.any([request.signal, AbortSignal.timeout(90)])
          ).catch(() => []),
    ]);
    const rejected = locallyRejectedTopics(profile);
    const supported = captions.filter(
      (post) =>
        externalNetworkInterestScore(
          post,
          network.selected.interests,
          network.topicScope
        ) === 0 && !externalPostTopics(post).some((tag) => rejected.has(tag))
    );
    const adjacent = [
      ...new Map(
        [...supported, ...linked].map((post) => [post.id, post])
      ).values(),
    ];
    // A supplemental snapshot must never overwrite a newer primary result.
    const primaryIds = new Set(
      [...page.items, ...(social?.items ?? []), ...(followed?.items ?? [])].map(
        (post) => post.id
      )
    );
    const recentlyServed = new Set<string>(history);
    const peerServed = new Set<string>(peerHistory);
    const relatedIds = new Set(
      adjacent
        .filter(
          (post) => !recentlyServed.has(post.id) && !primaryIds.has(post.id)
        )
        .map((post) => post.id)
    );
    let semanticCandidates = 0;
    // Public inventory has no viewer terms. Apply the same learned topic gate locally.
    if (rankedViewer && !exploring && mastodon.length) {
      const terms = localTopics;
      const semantic =
        level.data === 0 && breadth !== "focused"
          ? semanticMatches("mastodon", network.selected.interests)
          : new Set<string>();
      semanticCandidates = semantic.size;
      for (const post of mastodon) {
        if (
          isRelatedFeedPost(post, network, terms, neighbors) ||
          (semantic.size > 0 &&
            semantic.has(JSON.stringify([post.id, post.revision])) &&
            externalNetworkInterestScore(
              post,
              network.selected.interests,
              network.topicScope
            ) === 0 &&
            !externalPostTopics(post).some((tag) => rejected.has(tag)))
        ) {
          relatedIds.add(post.id);
        }
      }
    }
    // With an advancing but empty primary page, Math.min returns Infinity.
    // Wait for the next timestamp before merging. Terminal pages have no floor.
    const oldest =
      mode.data === "latest" && page.cursor
        ? Math.min(...page.items.map((post) => Date.parse(post.createdAt)))
        : 0;
    const candidates = [
      ...new Map(
        [
          ...(followed?.items ?? []),
          ...page.items,
          ...mastodon.filter(
            (post) =>
              (clips || post.media[0]?.type !== "video") &&
              Date.parse(post.createdAt) >= oldest
          ),
          ...(social?.items ?? []),
          ...adjacent.filter((post) => relatedIds.has(post.id)),
        ].map((post) => [post.id, post])
      ).values(),
    ];
    // This lookup races the existing visibility and safety checks. Never wait
    // for an optional trend signal on the response path.
    const pendingGrowth =
      mode.data === "trending" ? readTrendGrowth(cacheRedis, candidates) : null;
    const hidden = await hiddenExternalTargets(
      candidates.flatMap((post) =>
        post.source === "mastodon" ? [post.id, post.author.id] : [post.id]
      )
    );
    const stopFiltering = timing.start("filtering");
    const now = Date.now();
    const notBefore = feedHistoryStart(exploring ? "explore" : mode.data, now);
    // Latest is chronological even for a new signed-in reader. Guests still
    // need proven engagement, as do ranked cold starts and Trending.
    const requireEngagement =
      !viewer ||
      mode.data === "trending" ||
      (mode.data !== "latest" && coldStart);
    // A local short clip can have genuine endorsement on a small server
    // without reaching the cross-network Trending threshold.
    const allowLocalClip =
      content.data === "video" && mode.data !== "trending" && !exploring;
    // A signed-in reader explicitly following a topic need not wait for a
    // small instance to accumulate votes on a fresh, reviewed original.
    const allowFocusedOriginal =
      viewer &&
      !exploring &&
      mode.data === "personalized" &&
      network.selected.interests.length > 0;
    const visibleCandidates = filterExternalRecommendations(
      candidates.filter(
        (post) => !hidden.has(post.id) && !hidden.has(post.author.id)
      ),
      excluded
    );
    const measureClips =
      federated && !cursor && !prefetch && content.data === "video";
    const clipLoss = {
      clip_engagement_loss: 0,
      clip_label_loss: 0,
      clip_topic_loss: 0,
      clip_preference_loss: 0,
      clip_language_loss: 0,
      clip_age_loss: 0,
    };
    const matching = visibleCandidates.filter((post) => {
      // Evaluate the serving predicates once, in their existing order.
      const reject = (gate: keyof typeof clipLoss) => {
        if (measureClips && post.source === "mastodon" && hasVideo(post)) {
          clipLoss[gate] += 1;
        }
        return false;
      };
      if (!(
        !requireEngagement ||
        (viewer && mode.data === "trending"
          ? isExternalTrendingPost(post)
          : hasEstablishedEngagement(post)) ||
        (allowFocusedOriginal &&
          post.source === "mastodon" &&
          now - Date.parse(post.createdAt) <= 48 * 3_600_000 &&
          (post.media.length > 0 || post.text.length >= 80)) ||
        (allowLocalClip &&
          post.source === "mastodon" &&
          now - Date.parse(post.createdAt) <= 7 * 86_400_000 &&
          ((post.upstreamCounts.likes ?? 0) > 0 ||
            (post.upstreamCounts.reposts ?? 0) > 0))
      )) {
        return reject("clip_engagement_loss");
      }
      if (content.data === "video") {
        if (!hasVideo(post)) {
          return false;
        }
        if (
          blueskyLabelDecision(post, network.preferences.blueskyLabels)
            .visibility !== "show"
        ) {
          return reject("clip_label_loss");
        }
      }
      if (!includeExplicit && blueskyMediaIsExplicit(post)) {
        return reject("clip_label_loss");
      }
      if (
        level.data === 1 &&
        !(topics.length > 0 && externalNetworkInterestScore(post, topics) > 0)
      ) {
        return reject("clip_topic_loss");
      }
      if (
        !externalNetworkPostRecommended(
          level.data === 1 || relatedIds.has(post.id)
            ? {
                ...post,
                discoveryContext: {
                  interests: network.selected.interests,
                  level: level.data || 1,
                },
              }
            : post,
          network.preferences,
          network.selected.interests,
          network.topicScope
        )
      ) {
        return reject("clip_preference_loss");
      }
      if (
        !networkLanguageMatches(
          post.text,
          post.languages,
          network.preferences.contentLanguages ?? [network.preferences.language]
        )
      ) {
        return reject("clip_language_loss");
      }
      return (
        isFreshDiscoveryTimestamp(post.createdAt, now, notBefore) ||
        reject("clip_age_loss")
      );
    });
    // Recheck after merging every source, including already prepared pages.
    // A late decision must not reserve a slot or influence feature extraction.
    const contextual = matching.filter((post) => !discoveryContextGap(post));
    const ordinary = contextual.filter((post) => !isFeedPromotion(post));
    const policy = await promotionPolicy(ordinary, viewer);
    const eligibleCandidates = ordinary.filter(
      (post) => !policy.suppressed.has(post.id)
    );
    stopFiltering();
    const filtered = await timing.measure("safety", () =>
      filterExternalMediaSafety(eligibleCandidates, {
        enqueue: authority.acceptSafetyJobs,
        feed: true,
        includeExplicit,
      })
    );
    const stopFeatures = timing.start("inference");
    const metadata = await topicFeatures(
      filtered.map((post) => ({
        id: post.id,
        text: `${post.text} ${post.externalLink?.title ?? ""} ${post.media.map((media) => media.alt).join(" ")}`,
        declared: externalPostTopics(post),
        languages: post.languages,
        shared: true,
      })),
      cacheRedis
    );
    stopFeatures();
    const trendGrowth = pendingGrowth
      ? await Promise.race([pendingGrowth, undefined])
      : undefined;
    const stopRanking = timing.start("ranking");
    const primaryInterests = exploring
      ? exploreSeeds
      : network.selected.interests;
    let items =
      mode.data === "latest"
        ? filtered.toSorted(
            (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
          )
        : await scheduleExternalForViewer(
            filtered,
            profile,
            {
              allowExploration:
                exploring || level.data > 0 || relatedIds.size > 0,
              followedAuthors: followed?.followed,
              interests: level.data === 1 ? topics : primaryInterests,
              locale: networkRegionalLocale(network, locale.data),
              mode: mode.data,
              primaryIds: new Set(page.items.map((post) => post.id)),
              recentlyServed,
              peerServed,
              socialProof: social?.weights,
              captionConfidence: captionEvidence.confidence,
              topicScope: network.topicScope,
              topics: metadata,
              trendGrowth,
              video: content.data === "video",
            },
            (payload, size) =>
              scheduledPermutation(
                payload,
                size,
                false,
                undefined,
                undefined,
                request.signal
              )
          );
    if (exploring && mode.data !== "latest") {
      items = diversifyExploreCandidates(
        items,
        (post) => externalNetworkInterestScore(post, exploreSeeds) > 0
      );
    }
    // Mix source winners before splitting the ranked inventory window.
    if (mode.data !== "latest" && federated) {
      items = diversifyDiscoverySources(items, policy.demoted);
    }
    const exploration = relatedIds.size
      ? explorationBudget(
          profile,
          [
            ...new Set([
              ...localTopics,
              ...items
                .filter((post) => relatedIds.has(post.id))
                .flatMap(externalPostTopics),
            ]),
          ],
          breadth
        )
      : 0;
    if (mastodonOnly && relatedIds.size) {
      const neighborsOnPage = new Set(
        items.filter((post) => relatedIds.has(post.id)).slice(0, exploration)
      );
      items = items.filter(
        (post) => !relatedIds.has(post.id) || neighborsOnPage.has(post)
      );
    }
    const bounded = mastodonOnly
      ? { items: items.slice(0, 25), deferred: items.slice(25) }
      : boundDiscoveryPage(
          items,
          page.items,
          relatedIds,
          federated && mode.data === "latest" && !sourceStatus,
          exploration,
          expanded ? 20 : 50
        );
    ({ items } = bounded);
    // Keep the page boundary and all audience, safety and promotion decisions.
    const trial =
      viewer &&
      includeSocialCandidates &&
      federated &&
      !skipPrimary &&
      content.data === "all" &&
      !clips &&
      !refresh &&
      !prefetch &&
      breadth !== "focused" &&
      !sourceStatus &&
      !page.partial &&
      social &&
      !social.partial &&
      followed &&
      !followed.partial &&
      !policy.demoted.size &&
      !relatedIds.size
        ? await discoveryTrial(
            {
              viewer,
              profileId: network.selected.id,
              revision: network.revision,
            },
            items,
            request.signal
          )
        : undefined;
    if (trial) {
      ({ items } = trial);
    }
    if (mode.data !== "latest" && policy.demoted.size) {
      items = items.toSorted(
        (a, b) =>
          Number(policy.demoted.has(a.id)) - Number(policy.demoted.has(b.id))
      );
    }
    if (mode.data !== "latest") {
      items = spaceRepeatedPrompts(items, (post) => post.text);
    }
    // A late safety decision must never move Latest forward in time.
    // Newer rows can return on refresh. Ranked pages can retry them.
    const oldestEmitted =
      mode.data === "latest" && items.length
        ? Math.min(...items.map((post) => Date.parse(post.createdAt)))
        : null;
    const canResume = (post: { createdAt: string }) =>
      oldestEmitted === null || Date.parse(post.createdAt) <= oldestEmitted;
    let nextCursor = page.cursor;
    const deferredPrimary = bounded.deferred.filter(
      (post) => post.source === "bluesky"
    );
    if (window && deferredPrimary.length) {
      const remaining = page.cursor
        ? mastodon.filter(canResume)
        : bounded.deferred.filter((post) => post.source === "mastodon");
      nextCursor = await window.save(primaryOverflow, remaining, items);
      // Use the same schema, invalidation fences and lifetime as a discovery head.
      // Save only upstream rows, before annotations and signed observation tokens.
      await abortable(
        saveDiscoveryHead(
          window.primaryKey(nextCursor, clips),
          { ...page, items: deferredPrimary },
          primaryReadAt
        ),
        AbortSignal.timeout(200)
      ).catch(() => {
        throw new ProtocolGatewayError(503, "continuation_unavailable");
      });
    } else if (window && page.cursor && page.cursor !== cursor) {
      nextCursor = await window.save(
        page.cursor,
        mastodon.filter(canResume),
        items
      );
    } else if (window && !page.cursor && !sourceStatus) {
      const pending = bounded.deferred.filter(
        (post) =>
          post.source === "mastodon" &&
          !relatedIds.has(post.id) &&
          canResume(post)
      );
      if (pending.length) {
        nextCursor = await window.save(federatedTail, pending, items);
      }
    }
    stopRanking();
    // A prepared page may contain counters sampled at several different times.
    if (
      !cursor &&
      !page.partial &&
      !sourceStatus &&
      (mastodon.length > 0 ||
        page.items.some((post) => post.countersObservedAt !== undefined))
    ) {
      after(async () => {
        const primary = new Set(page.items);
        const eligible = filtered.filter(
          (post) =>
            (primary.has(post) || post.source === "mastodon") &&
            !blueskyMediaIsExplicit(post) &&
            blueskyLabelDecision(post).visibility === "show" &&
            (!includeExplicit ||
              (!post.media.length && !post.externalLink?.thumbnailUrl))
        );
        await recordTrendGrowth(cacheRedis, eligible);
      });
    }
    after(async () => {
      await Promise.all(
        items
          .filter(
            (post) =>
              !blueskyMediaIsExplicit(post) &&
              blueskyLabelDecision(post).visibility === "show"
          )
          .map((post) =>
            recordSharedTopicRelations(
              externalPostTopics(post),
              `${post.source}:${post.id}`
            ).catch(() => {
              // Shared topic learning is best effort.
            })
          )
      );
    });
    const states = await timing.measure("hydration", () =>
      discoveryMetadata("external-engagements", request.signal, () =>
        externalPostStates(
          items.map((post) => post.id),
          session?.user.id
        )
      )
    );
    const stopSerialization = timing.start("serialization");
    const response = Response.json({
      ...page,
      cursor: nextCursor,
      discoveryLevel: level.data,
      items: await Promise.all(
        items.map(async (post, position) => ({
          ...(social ? social.annotate(post) : post),
          ...(level.data > 0 || relatedIds.has(post.id)
            ? {
                discoveryContext: {
                  interests: network.selected.interests,
                  level: level.data || 1,
                },
              }
            : {}),
          asm: states?.get(post.id),
          ...(viewer
            ? {
                networkRecommendationToken: await discoveryMetadata(
                  "bluesky-receipts",
                  request.signal,
                  () =>
                    signNetworkObservation(viewer, {
                      authorId: post.author.id,
                      ...(trial
                        ? {
                            discovery: {
                              policy: "discovery-mmr-v2",
                              arm: trial.arm,
                              position,
                            },
                          }
                        : {}),
                      historySurface: servedSurface,
                      hasImage: post.media.some(
                        (media) => media.type === "image"
                      ),
                      hasVideo: post.media.some(
                        (media) => media.type === "video"
                      ),
                      postId: post.id,
                      profileId: network.selected.id,
                      publicContent:
                        !blueskyMediaIsExplicit(post) &&
                        blueskyLabelDecision(post).visibility === "show",
                      revision: network.revision,
                      source: post.source,
                      topics: metadata.get(post.id) ?? [],
                    })
                ),
              }
            : {}),
        }))
      ),
      moreRelatedTopics:
        level.data === 1 && neighbors.length > (topicPage.data + 1) * 5,
      partial:
        page.partial || Boolean(social?.partial) || Boolean(followed?.partial),
    });
    stopSerialization();
    const counts = {
      mastodon_candidates: mastodon.length,
      mastodon_in_window: candidates.filter(
        (post) => post.source === "mastodon"
      ).length,
      mastodon_trending: mastodon.filter(isExternalTrendingPost).length,
      mastodon_review_input: eligibleCandidates.filter(
        (post) => post.source === "mastodon"
      ).length,
      refresh: Number(refresh),
      mastodon_clips: mastodon.filter((post) => post.media[0]?.type === "video")
        .length,
      mastodon_matched: matching.filter((post) => post.source === "mastodon")
        .length,
      mastodon_eligible: filtered.filter((post) => post.source === "mastodon")
        .length,
      exploration,
      semanticCandidates,
      mastodon_related: mastodon.filter((post) => relatedIds.has(post.id))
        .length,
      mastodon_topic: mastodon.filter(
        (post) =>
          externalNetworkInterestScore(
            post,
            network.selected.interests,
            network.topicScope
          ) > 0
      ).length,
      mastodon_after_policy: ordinary.filter(
        (post) => post.source === "mastodon"
      ).length,
      growth_signals: trendGrowth?.size ?? 0,
      rising_delivered:
        mode.data === "trending"
          ? items.filter((post) => !hasEstablishedEngagement(post)).length
          : 0,
      mastodon_delivered: items.filter((post) => post.source === "mastodon")
        .length,
      primary: page.items.length,
      expanded_window: Number(expanded && page.items.length > 20),
      head_from_tail: expanded
        ? items.filter(
            (item) => page.items.findIndex((post) => post.id === item.id) >= 20
          ).length
        : 0,
      head_repeated: items.filter((item) => recentlyServed.has(item.id)).length,
      peer_repeated: items.filter((item) => peerServed.has(item.id)).length,
      peer_candidates: filtered.filter((item) => peerServed.has(item.id))
        .length,
      primary_deferred: deferredPrimary.length,
      adjacent: adjacent.length,
      caption_anchors: catalog?.edges.length ?? 0,
      caption_links: captionEvidence.related.length,
      caption_matches: captionEvidence.candidates.length,
      caption_direct: captions.filter(
        (post) =>
          externalNetworkInterestScore(
            post,
            network.selected.interests,
            network.topicScope
          ) > 0
      ).length,
      adjacent_learned: neighbors.length,
      caption_restored: captions.length,
      caption_related: supported.length,
      caption_ranked: items.filter(
        (post) => captionEvidence.confidence(post) > 0
      ).length,
      adjacent_terms: adjacentTopics.length,
      adjacent_received: adjacentReceived,
      adjacent_novel: relatedIds.size,
      adjacent_eligible: filtered.filter((post) => relatedIds.has(post.id))
        .length,
      social_candidates: social?.items.length ?? 0,
      following_candidates: followed?.items.length ?? 0,
      social_deferred: Number(
        Boolean(includeSocialCandidates && viewer && !skipPrimary && !social)
      ),
      following_deferred: Number(
        Boolean(includeSocialCandidates && viewer && !skipPrimary && !followed)
      ),
      graph_partial: Number(Boolean(social?.partial || followed?.partial)),
      primary_partial: Number(Boolean(page.partial)),
      unique: candidates.length,
      visible: candidates.filter(
        (post) => !hidden.has(post.id) && !hidden.has(post.author.id)
      ).length,
      context_excluded: matching.length - contextual.length,
      promotion_rules: contextual.length - ordinary.length,
      promotion_policy: ordinary.length - eligibleCandidates.length,
      eligible: eligibleCandidates.length,
      safe: filtered.length,
      measured_growth: trendGrowth
        ? filtered.filter((post) => trendGrowth.has(post.id)).length
        : 0,
      delivered: items.length,
      ...(prefetch ? { prefetched: items.length } : {}),
      authors: new Set(items.map((post) => post.author.id)).size,
      related: items.filter((post) => relatedIds.has(post.id)).length,
    };
    if (federated && !cursor && !prefetch) {
      getWebLogger()?.info(
        {
          event: "feed.discovery.coverage",
          ...(trial ? { discovery_mmr_v2: trial.arm } : {}),
          serving_surface: exploring ? "explore" : "default",
          ...(measureClips
            ? {
                mastodon_window_videos: countMastodonVideos(candidates),
                mastodon_visible_videos: countMastodonVideos(visibleCandidates),
                ...clipLoss,
              }
            : {}),
          adjacent_read: adjacentRead,
          mode: mode.data,
          content: content.data,
          ...counts,
        },
        "Feed candidate counts"
      );
    }
    for (const [stage, count] of Object.entries(counts)) {
      funnel.add(count, {
        stage,
        content: content.data,
        mode: mode.data,
        page: cursor ? "continuation" : "head",
      });
    }
    const selectedSources = mastodonOnly ? "mastodon" : "all";
    for (const report of externalServingReports({
      selection: federated ? selectedSources : "bluesky",
      eligible: eligibleCandidates,
      safe: filtered,
      delivered: items,
      blueskyReason: sourceStatus?.reason,
      matches: network.selected.interests.length
        ? (post) =>
            externalNetworkInterestScore(
              post,
              network.selected.interests,
              network.topicScope
            ) > 0
        : undefined,
    })) {
      reportFeedServing({ ...report, mode: mode.data });
    }
    // Probes and speculative navigation reads are not impressions.
    if (rankedViewer && !refresh && !prefetch && !sourceStatus) {
      after(() =>
        recordServedIds(
          rankedViewer,
          servedSurface,
          items.map((post) => post.id)
        )
      );
    }
    return response;
  });
}
