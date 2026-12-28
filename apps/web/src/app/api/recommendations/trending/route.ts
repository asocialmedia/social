import {
  registerFeedActivity,
  promotionPolicy,
  consumeRateLimit,
  getClientIpFromRequest,
} from "@asm/db";
import type { DiscoveryPage } from "@asm/protocols/discovery";
import { abortable } from "@asm/protocols/discovery";
import { after } from "next/server";

import {
  fetchBlueskyTrendingTopics,
  getTrendingFeed,
} from "@/components/home/sidebars/right/trending-actions";
import type { TrendingFeed } from "@/components/home/sidebars/right/trending-actions";
import {
  filterTrendingForInterests,
  safeTrendLabel,
  weaveTrendingItems,
} from "@/components/home/sidebars/right/trending-utils";
import { getSessionFromApi } from "@/lib/auth/session";
import {
  cachedDiscoveryHead,
  discoveryCacheKey,
} from "@/lib/protocols/discovery-cache";
import {
  discoveryActivity,
  preparedDiscovery,
  focusedDiscoveryTopics,
} from "@/lib/protocols/prepared-discovery";
import {
  discoveryTopics,
  relatedFeedTopics,
} from "@/lib/protocols/recommendations";
import { readBlueskyDiscovery } from "@/lib/protocols/service";
import {
  interestTrendingTopics,
  isTrendingEvidence,
} from "@/lib/recommendations/interest-trending";
import {
  networkFeedContext,
  networkRegionalLocale,
} from "@/lib/recommendations/network-context";
import {
  mixNetworkTopics,
  networkCoverage,
} from "@/lib/recommendations/network-trends";

async function readTrendingGroup(
  terms: string[],
  locale: string,
  signal: AbortSignal,
  index: number,
  prepared: boolean,
  refresh: boolean
) {
  // Sidebar topics stay public-safe even when a viewer has opted into adult media.
  const [trending, personalized] = await Promise.all([
    cachedDiscoveryHead(discoveryCacheKey("trending", locale, terms)),
    prepared
      ? null
      : cachedDiscoveryHead(discoveryCacheKey("personalized", locale, terms)),
  ]);
  const pages = [trending, personalized].filter((entry) => entry !== null);
  if (prepared) {
    return pages;
  }
  const read = (cursor?: string) => {
    signal.throwIfAborted();
    // Only the direct and first related group may start upstream work.
    return abortable(
      readBlueskyDiscovery(
        "trending",
        cursor,
        signal,
        crypto.randomUUID(),
        locale,
        terms,
        false,
        "all",
        index > 1 || Boolean(cursor)
      ),
      signal
    );
  };
  let head: DiscoveryPage | undefined = trending?.page;
  if (
    refresh ||
    !pages.some(({ page }) =>
      page.items.some((item) => isTrendingEvidence(item, Date.now()))
    )
  ) {
    const at = Date.now();
    try {
      head = await read();
      pages.push({ at, page: head });
    } catch (error) {
      if (!pages.length) {
        throw error;
      }
      return pages.map((entry) => ({
        ...entry,
        page: { ...entry.page, partial: true },
      }));
    }
  }
  // One inventory continuation can corroborate sparse topics without another public search.
  if (index === 0 && head?.cursor && !signal.aborted) {
    const at = Date.now();
    const next = await read(head.cursor).catch(() => null);
    if (next?.items.length) {
      pages.push({ at, page: next });
    }
  }
  return pages;
}

export async function GET(request: Request) {
  const headers = { "cache-control": "private, no-store", vary: "Cookie" };
  const query = new URL(request.url).searchParams;
  const nativeOnly = query.get("part") === "asm";
  const network = query.get("part") === "network";
  const externalOnly = network || query.get("part") === "bluesky";
  const session = await getSessionFromApi();
  const rate = await consumeRateLimit({
    bucket: externalOnly ? "sidebar-trending-bluesky" : "sidebar-trending",
    identifier: session?.user.id ?? `guest:${getClientIpFromRequest(request)}`,
    limit: session ? 30 : 10,
    windowSeconds: 60,
  });
  if (!rate.allowed) {
    return Response.json(
      { error: "Try again shortly" },
      {
        headers: { ...headers, "retry-after": String(rate.retryAfterSeconds) },
        status: 429,
      }
    );
  }
  const refresh = query.get("refresh") === "1";
  const loadSharedTrends = async (): Promise<TrendingFeed> => {
    if (externalOnly) {
      const topics = await fetchBlueskyTrendingTopics(refresh);
      return { items: topics, topAura: [], unavailable: [] };
    }
    return getTrendingFeed(refresh, !nativeOnly);
  };
  const global = Promise.allSettled([loadSharedTrends()]);
  const context = await networkFeedContext(
    session?.user.id,
    query.get("profile") ?? undefined
  );
  const interests = context.selected.interests.length
    ? context.selected.interests
    : discoveryTopics(context.profile, [], context.topicScope);
  const coverage = network
    ? networkCoverage(context, interests, session?.user.id, request.signal)
    : null;
  const topics = focusedDiscoveryTopics(context);
  const focused = interests.length > 0;
  const neighbors = nativeOnly
    ? []
    : relatedFeedTopics(context).filter(safeTrendLabel).slice(0, 15);
  const locale = networkRegionalLocale(context, "en");
  const activity =
    focused &&
    !nativeOnly &&
    session?.user.id &&
    !context.preferences.showExplicitContent &&
    process.env.ASM_FEED_REFRESH === "1" &&
    process.env.ASM_SCHEDULER_URL &&
    process.env.ASM_SCHEDULER_TOKEN
      ? discoveryActivity(session.user.id, context, locale, "all")
      : undefined;
  if (activity) {
    after(async () => {
      await registerFeedActivity(activity, interests).catch(() => false);
    });
  }
  const [[globalResult], [personalized]] = await Promise.all([
    global,
    Promise.allSettled([
      focused && !nativeOnly
        ? (async () => {
            const prepared = activity
              ? await preparedDiscovery(activity, context, true)
              : null;
            const preparedPosts = prepared
              ? [...prepared.page.items, ...prepared.related]
              : [];
            const signal = AbortSignal.any([
              request.signal,
              AbortSignal.timeout(750),
            ]);
            const warm =
              !refresh &&
              preparedPosts.some((post) =>
                isTrendingEvidence(post, Date.now())
              );
            const groups = [
              topics,
              ...Array.from(
                { length: Math.ceil(neighbors.length / 5) },
                (_, index) => neighbors.slice(index * 5, index * 5 + 5)
              ),
            ].filter((terms) => terms.length);
            const results = await Promise.allSettled(
              groups.map((terms, index) =>
                readTrendingGroup(terms, locale, signal, index, warm, refresh)
              )
            );
            const pages = results.flatMap((result) =>
              result.status === "fulfilled" ? result.value : []
            );
            if (prepared) {
              pages.push({
                at: prepared.at,
                page: {
                  items: preparedPosts,
                  cursor: null,
                  partial: prepared.page.partial || prepared.relatedPartial,
                },
              });
            }
            if (groups.length && !pages.length) {
              throw new Error("Trending discovery unavailable");
            }
            // Check each revision once. A newer rejected edit must not revive a cached version.
            const unique = new Map(
              pages
                .toSorted((a, b) => a.at - b.at)
                .flatMap(({ page }) =>
                  page.items.map((post) => [post.id, post] as const)
                )
            );
            const candidates = [...unique.values()].filter(
              (post) => post.source === "bluesky"
            );
            const policy = await promotionPolicy(candidates, session?.user.id);
            return {
              items: interestTrendingTopics(
                candidates.filter(
                  (post) =>
                    !policy.suppressed.has(post.id) &&
                    !policy.demoted.has(post.id)
                ),
                { ...context, neighbors, selected: { interests } }
              ),
              partial:
                results.some((result) => result.status === "rejected") ||
                pages.some(({ page }) => page.partial),
            };
          })()
        : Promise.resolve({ items: [], partial: false }),
    ]),
  ]);
  const extra = await coverage;
  if (
    !extra?.mastodon.length &&
    !extra?.rss.length &&
    globalResult.status === "rejected" &&
    (nativeOnly || !focused || personalized.status === "rejected")
  ) {
    return Response.json(
      { error: "Trending is temporarily unavailable" },
      { headers, status: 503 }
    );
  }
  const data =
    globalResult.status === "fulfilled"
      ? globalResult.value
      : {
          items: [],
          topAura: [],
          unavailable: externalOnly
            ? (["bluesky"] as const)
            : (["hashtags", "mentions", "aura"] as const),
        };
  let items = filterTrendingForInterests(
    data.items,
    interests,
    context.preferences.avoidedTopics,
    context.topicScope
  );
  const related =
    personalized.status === "fulfilled" ? personalized.value.items : [];
  if (!related.length && !items.length && !context.selected.interests.length) {
    items = filterTrendingForInterests(
      data.items,
      [],
      context.preferences.avoidedTopics,
      context.topicScope
    );
  }
  const networkTopics = [
    ...new Map(
      [
        ...items.filter((item) => item.type === "bluesky_topic"),
        ...related,
      ].map((item) => [item.topic.toLowerCase(), item])
    ).values(),
  ];
  if (neighbors.length) {
    const seen = new Set(networkTopics.map((item) => item.topic.toLowerCase()));
    const adjacent = filterTrendingForInterests(
      data.items.filter((item) => item.type === "bluesky_topic"),
      neighbors,
      context.preferences.avoidedTopics,
      context.topicScope
    );
    for (const item of adjacent) {
      if (
        item.type === "bluesky_topic" &&
        !seen.has(item.topic.toLowerCase())
      ) {
        networkTopics.push(item);
        seen.add(item.topic.toLowerCase());
      }
    }
  }
  const hasBluesky = networkTopics.length > 0;
  return Response.json(
    {
      items: weaveTrendingItems(
        items.filter(
          (item) => item.type === "mention" || item.type === "hashtag"
        ),
        extra
          ? mixNetworkTopics(networkTopics, extra.mastodon, extra.rss)
          : networkTopics,
        30
      ),
      topAura: data.topAura,
      unavailable: [
        ...new Set([
          ...(extra?.unavailable ?? []),
          ...data.unavailable.filter(
            (source) => source !== "bluesky" || !hasBluesky
          ),
          ...(focused &&
          !nativeOnly &&
          (personalized.status === "rejected" || personalized.value.partial)
            ? ["bluesky"]
            : []),
        ]),
      ],
    },
    { headers }
  );
}
