import {
  consumeRateLimit,
  getCachedCommunityCategoryCounts,
  getCachedCommunityDiscoveryStats,
  getCachedCommunitySections,
  getCachedMostActiveCategory,
  getCachedTopCommunities,
  getCachedTopCommunitiesByAura,
  getCommunityAuraMap,
  getCommunityCategoryCounts,
  getCommunityCategory,
  getJoinedCommunities,
  getRecentlyVisitedCommunities,
  getTrustedIngressIp,
  listCommunities,
  searchCommunities,
} from "@asm/db";
import { createLogger } from "@asm/logger";

import { createCommunity } from "@/communities/actions";
import { readOptionalViewer } from "@/lib/auth/read-viewer";
import { explicitContentEnabled } from "@/lib/posts/explicit-content-enabled";

const logger = createLogger({ serviceName: "community-api" });

// Public community reads are safe for a short shared cache; the guest payload
// carries no viewer-specific data (empty joined/recent visits), so a CDN or
// reverse proxy may serve one copy to many visitors. Logged-in responses are
// always viewer-specific and must not be shared.
const GUEST_CACHE_HEADER = "public, s-maxage=30, stale-while-revalidate=120";

// The SQL search behind `q` is the only genuinely expensive path here (it runs
// before the trigram index is warm and on every keystroke), so it is bucketed
// separately from plain browsing. Per-user when signed in, per-IP otherwise.
const SEARCH_RATE_LIMIT = 60;

async function json(payload: unknown, userId: string) {
  const allowMature = await explicitContentEnabled(userId);
  const headers = new Headers({
    "cache-control": "private, no-store",
    vary: "Cookie",
  });
  if (!userId) {
    headers.set("cache-control", GUEST_CACHE_HEADER);
  }
  if (allowMature) {
    return Response.json(payload, { headers });
  }
  return new Response(
    JSON.stringify(payload, (_key, value: unknown) => {
      if (!Array.isArray(value)) {
        return value;
      }
      return value.filter((entry: unknown) => {
        if (!entry || typeof entry !== "object") {
          return true;
        }
        const item = "community" in entry ? entry.community : entry;
        return !(
          item &&
          typeof item === "object" &&
          "mature" in item &&
          item.mature === true
        );
      });
    }),
    {
      headers: new Headers({
        ...Object.fromEntries(headers),
        "content-type": "application/json",
      }),
    }
  );
}

// Discovery listing + search. Public for everyone; when a session exists the
// response also carries the viewer's joined communities so the discovery page
// can flag the ones already joined without a second round trip.
export async function GET(request: Request) {
  const viewer = await readOptionalViewer();
  if (viewer instanceof Response) {
    return viewer;
  }
  const userId = viewer?.id ?? "";
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const categoryKey = url.searchParams.get("category")?.trim() || "all";
  const cursor = url.searchParams.get("cursor")?.trim() || undefined;
  const joinedOnly = url.searchParams.get("joined") === "1";
  const limitParam = Number(url.searchParams.get("limit") ?? "24");
  // Clamp before the value reaches the service so an explicit ?limit=100000
  // cannot ask Postgres for a whole directory in one page.
  const limit = Number.isFinite(limitParam)
    ? Math.min(Math.max(Math.trunc(limitParam), 1), 48)
    : 24;

  try {
    // The sidebar rail only needs the viewer's joined communities; skip the
    // listing, the counts and the totals entirely for that call.
    if (joinedOnly) {
      const joined = userId ? await getJoinedCommunities(userId) : [];
      return json(
        {
          auras: {},
          communities: [],
          counts: {},
          joined,
          nextCursor: null,
          sections: { growing: [], trending: [] },
          sidebar: {
            activeCategory: null,
            popular: [],
            recentVisits: [],
            topByAura: [],
          },
          stats: { communities: 0, members: 0, posts: 0 },
          total: joined.length,
        },
        userId
      );
    }

    const category = getCommunityCategory(categoryKey);
    if (url.searchParams.get("visibility") === "discoverable") {
      if (q) {
        const allowance = await consumeRateLimit({
          bucket: "community-search",
          identifier: userId || getTrustedIngressIp(request.headers),
          limit: SEARCH_RATE_LIMIT,
          windowSeconds: 60,
        });
        if (!allowance.allowed) {
          return Response.json(
            { error: "Too many searches. Please slow down." },
            { status: 429 }
          );
        }
      }
      const [
        result,
        counts,
        publicStats,
        joined,
        popular,
        topByAura,
        activeCategory,
        recentVisits,
        rawSections,
      ] = await Promise.all([
        q
          ? searchCommunities(q, limit, true).then((searchResult) => ({
              ...searchResult,
              nextCursor: null,
            }))
          : listCommunities({
              categories: category?.topics.length
                ? [...category.topics]
                : undefined,
              cursor,
              includePrivate: true,
              limit,
            }),
        getCommunityCategoryCounts(true),
        getCachedCommunityDiscoveryStats(),
        userId ? getJoinedCommunities(userId) : Promise.resolve([]),
        getCachedTopCommunities(),
        getCachedTopCommunitiesByAura(),
        getCachedMostActiveCategory(),
        userId ? getRecentlyVisitedCommunities(userId) : Promise.resolve([]),
        !q && !cursor && category?.key === "all"
          ? getCachedCommunitySections()
          : Promise.resolve({ growing: [], trending: [] }),
      ]);
      const identities = result.communities.map((community) =>
        community.type === "PRIVATE"
          ? {
              _count: { members: community._count.members },
              accentColor: community.accentColor,
              avatarUrl: community.avatarUrl,
              bannerUrl: community.bannerUrl,
              createdAt: community.createdAt,
              description: community.description,
              id: community.id,
              mature: community.mature,
              name: community.name,
              slug: community.slug,
              topics: community.topics,
              type: community.type,
            }
          : community
      );
      const joinedIds = new Set(joined.map((community) => community.id));
      const sections = {
        growing: rawSections.growing.filter(
          (community) => !joinedIds.has(community.id)
        ),
        trending: rawSections.trending.filter(
          (community) => !joinedIds.has(community.id)
        ),
      };
      const auras = await getCommunityAuraMap(
        [
          ...result.communities.filter(
            (community) => community.type !== "PRIVATE"
          ),
          ...popular,
          ...topByAura,
          ...rawSections.growing,
          ...rawSections.trending,
        ].map((community) => community.id)
      );
      return json(
        {
          auras,
          communities: identities,
          counts,
          joined,
          nextCursor: result.nextCursor,
          sections,
          sidebar: { activeCategory, popular, recentVisits, topByAura },
          stats: { ...publicStats, communities: counts.all ?? 0 },
          total: result.total,
        },
        userId
      );
    }

    // Everything here is independent of the listing, so it is issued as ONE
    // batch rather than two sequential Promise.alls: splitting them put a whole
    // extra database-pool round trip on the critical path of every discovery
    // load. The sidebar is GLOBAL (its leaderboards and the viewer's own recent
    // trail describe the wider directory, not the current query), so fetching it
    // here means searching or filtering the grid never blanks it. All cached.
    const [
      counts,
      joined,
      stats,
      popular,
      topByAura,
      activeCategory,
      recentVisits,
    ] = await Promise.all([
      getCachedCommunityCategoryCounts(),
      // Per-user, so deliberately not cached server-side: the viewer's own
      // membership must never lag a join/leave, and the query is a single
      // indexed join. The browser caches it (React Query, 60s) and invalidates
      // it on the same mutations.
      userId ? getJoinedCommunities(userId) : Promise.resolve([]),
      getCachedCommunityDiscoveryStats(),
      getCachedTopCommunities(),
      getCachedTopCommunitiesByAura(),
      getCachedMostActiveCategory(),
      userId ? getRecentlyVisitedCommunities(userId) : Promise.resolve([]),
    ]);
    const sidebar = { activeCategory, popular, recentVisits, topByAura };

    // A search overrides the category filter: the query is the intent, so the
    // grid's curated rails are suppressed (an empty sections payload). The
    // sidebar above is deliberately unaffected.
    if (q) {
      // Per-user when signed in, per-IP for guests. Fails open, like every
      // other limiter in the app, so a Redis outage never blocks search.
      const searchLimit = await consumeRateLimit({
        bucket: "community-search",
        // Signed-in callers are bucketed by account; guests by their trusted
        // ingress IP (Cloudflare's cf-connecting-ip). Never a shared "guest"
        // bucket, which would let one flooder lock out every visitor.
        identifier: userId || getTrustedIngressIp(request.headers),
        limit: SEARCH_RATE_LIMIT,
        windowSeconds: 60,
      });
      if (!searchLimit.allowed) {
        return Response.json(
          { error: "Too many searches. Please slow down." },
          {
            headers: {
              "retry-after": String(searchLimit.retryAfterSeconds),
            },
            status: 429,
          }
        );
      }

      const result = await searchCommunities(q, limit);
      const auras = await getCommunityAuraMap([
        ...result.communities.map((community) => community.id),
        ...popular.map((community) => community.id),
        ...topByAura.map((community) => community.id),
        ...recentVisits.map((visit) => visit.community.id),
        ...joined.map((community) => community.id),
      ]);
      return json(
        {
          auras,
          communities: result.communities,
          counts,
          joined,
          nextCursor: null,
          sections: { growing: [], trending: [] },
          sidebar,
          stats,
          total: result.total,
        },
        userId
      );
    }

    const page = await listCommunities({
      categories: category?.topics.length ? [...category.topics] : undefined,
      cursor,
      limit,
    });

    // The curated rails only belong on the unfiltered first page; deeper pages
    // and category-filtered views reuse the listing without them.
    const isDefaultView = !cursor && category?.key === "all";
    const rawSections = isDefaultView
      ? await getCachedCommunitySections()
      : { growing: [], trending: [] };

    // The rails are for DISCOVERY: a community the viewer already belongs to
    // is already shown by "Joined communities", so it is dropped from both
    // rails rather than repeated. Filtering here (not in the query) keeps the
    // cached section payload viewer-agnostic. The sidebar (already built above)
    // is global and deliberately not filtered this way.
    const joinedIds = new Set(joined.map((community) => community.id));
    const sections = {
      growing: rawSections.growing.filter(
        (community) => !joinedIds.has(community.id)
      ),
      trending: rawSections.trending.filter(
        (community) => !joinedIds.has(community.id)
      ),
    };

    // One batched aggregate covers every community on this response (grid +
    // both rails + the joined rail + the sidebar lists), so per-card aura costs
    // a single query.
    const auras = await getCommunityAuraMap([
      ...page.communities.map((community) => community.id),
      ...joined.map((community) => community.id),
      ...sections.growing.map((community) => community.id),
      ...sections.trending.map((community) => community.id),
      ...sidebar.popular.map((community) => community.id),
      ...sidebar.topByAura.map((community) => community.id),
      ...sidebar.recentVisits.map((visit) => visit.community.id),
    ]);

    return json(
      {
        auras,
        communities: page.communities,
        counts,
        joined,
        nextCursor: page.nextCursor,
        sections,
        sidebar,
        stats,
        total: page.total,
      },
      userId
    );
  } catch (error) {
    logger.error({ error: String(error) }, "community list failed");
    return Response.json(
      { error: "Couldn't load communities" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const payload: unknown = await request.json();
    const community = await createCommunity(payload);
    return Response.json(community, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Couldn't create community";
    const status = message === "Sign in to do that" ? 401 : 400;
    return Response.json({ error: message }, { status });
  }
}
