import {
  registerFeedActivity,
  consumeRateLimit,
  getClientIpFromRequest,
} from "@asm/db";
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
} from "@/lib/protocols/prepared-discovery";
import {
  discoveryTopics,
  relatedFeedTopics,
} from "@/lib/protocols/recommendations";
import { readBlueskyDiscovery } from "@/lib/protocols/service";
import { interestTrendingTopics } from "@/lib/recommendations/interest-trending";
import {
  networkFeedContext,
  networkRegionalLocale,
} from "@/lib/recommendations/network-context";

export async function GET(request: Request) {
  const headers = { "cache-control": "private, no-store", vary: "Cookie" };
  const query = new URL(request.url).searchParams;
  const nativeOnly = query.get("part") === "asm";
  const blueskyOnly = query.get("part") === "bluesky";
  const session = await getSessionFromApi();
  const rate = await consumeRateLimit({
    bucket: blueskyOnly ? "sidebar-trending-bluesky" : "sidebar-trending",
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
    if (blueskyOnly) {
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
  const topics = discoveryTopics(
    context.profile,
    interests,
    context.topicScope
  );
  const focused = interests.length > 0;
  const neighbors = nativeOnly
    ? []
    : relatedFeedTopics(context).filter(safeTrendLabel).slice(0, 15);
  const locale = networkRegionalLocale(context, "en");
  // Sidebar labels are public discovery surfaces even for opted-in adults.
  const explicit = false;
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
            const evidence = prepared
              ? interestTrendingTopics(
                  [...prepared.page.items, ...prepared.related],
                  {
                    ...context,
                    neighbors,
                    selected: { ...context.selected, interests },
                  }
                )
              : [];
            if (prepared && evidence.length && !refresh) {
              return {
                items: evidence,
                partial: prepared.page.partial || prepared.relatedPartial,
              };
            }
            const signal = AbortSignal.any([
              request.signal,
              AbortSignal.timeout(750),
            ]);
            const readHead = async (terms: string[], inventoryOnly = false) => {
              const cached = await cachedDiscoveryHead(
                discoveryCacheKey("personalized", locale, terms, explicit)
              );
              return (
                cached?.page ??
                abortable(
                  readBlueskyDiscovery(
                    "personalized",
                    undefined,
                    signal,
                    crypto.randomUUID(),
                    locale,
                    terms,
                    explicit,
                    "all",
                    inventoryOnly
                  ),
                  signal
                )
              );
            };
            // Read deeper pools from existing inventory only, under the same deadline.
            const results = await Promise.allSettled([
              readHead(topics),
              ...Array.from(
                { length: Math.ceil(neighbors.length / 5) },
                (_, index) =>
                  readHead(neighbors.slice(index * 5, index * 5 + 5), index > 0)
              ),
            ]);
            const pages = results.flatMap((result) =>
              result.status === "fulfilled" ? [result.value] : []
            );
            if (!pages.length && evidence.length) {
              return { items: evidence, partial: true };
            }
            if (!pages.length) {
              throw new Error("Trending discovery unavailable");
            }
            return {
              items: interestTrendingTopics(
                [
                  ...pages.flatMap((page) => page.items),
                  ...(prepared?.page.items ?? []),
                  ...(prepared?.related ?? []),
                ],
                {
                  ...context,
                  neighbors,
                  selected: { ...context.selected, interests },
                }
              ),
              partial:
                pages.length < results.length ||
                pages.some((page) => page.partial),
            };
          })()
        : Promise.resolve({ items: [], partial: false }),
    ]),
  ]);
  if (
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
          unavailable: blueskyOnly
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
        items.filter((item) => item.type !== "bluesky_topic"),
        networkTopics,
        30
      ),
      topAura: data.topAura,
      unavailable: [
        ...new Set([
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
