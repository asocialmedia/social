import { createHash } from "node:crypto";

import {
  cacheRedis,
  prisma,
  rawQuery,
  scheduleRanking,
  scheduleWorldMix,
} from "@asm/db";
import {
  abortable,
  findWorldClusters,
  headlineSimhash,
  keywordTopicKeys,
  rankSnapshot,
} from "@asm/protocols/discovery";
import type { WorldRotationState } from "@asm/protocols/discovery";
import { searchWorld, sortWorld, worldStats } from "@asm/ui/lib/world-filters";
import type { WorldSort } from "@asm/ui/lib/world-filters";
import {
  outletsInCategory,
  outletThemes,
  sources,
} from "@asm/ui/lib/world-stories";
import type {
  Outlet,
  WorldCategory,
  WorldEntry,
  WorldPage,
  WorldStory,
} from "@asm/ui/lib/world-stories";
import { metrics } from "@opentelemetry/api";

import { getWebLogger } from "@/lib/otel";
import type { NetworkFeedContext } from "@/lib/recommendations/network-context";
import {
  readServedIds,
  recordServedIds,
} from "@/lib/recommendations/served-set";

import articleStateSql from "./article-state.sql" with { type: "text" };
import { eligibleWorldStories } from "./eligibility";
import { readOpens } from "./opens";
import {
  freshPublisherOrder,
  balancePublishers,
  articleWindow,
  editionTrends,
  homeCandidates,
  scoreArticles,
  articleDiversity,
} from "./ranking";
import { publicStory } from "./stories";
import { worldImageStatuses } from "./thumbnails";

interface Options {
  edition?: string;
  source: Outlet | "all";
  category?: WorldCategory;
  sort: WorldSort;
  query: string;
  home: boolean;
  viewer: string;
  rotationScope?: string;
  pinned?: readonly Outlet[];
  muted?: readonly Outlet[];
  context?: NetworkFeedContext;
  live?: boolean;
}

const ROTATION_TTL_SECONDS = 900;
const homeCoverage = metrics
  .getMeter("asm-web")
  .createHistogram("asm.world.home.publishers");

async function readRotationState(
  scope: string | undefined
): Promise<WorldRotationState | undefined> {
  if (!scope) {
    return undefined;
  }
  const raw = await abortable(
    cacheRedis.get(`asm:world:recent:${scope}:v1`),
    AbortSignal.timeout(250)
  ).catch(() => null);
  if (!raw) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(raw) as WorldRotationState;
    if (typeof parsed !== "object" || parsed === null) {
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
}

const validSources = new Set<string>(sources);

function decayCounts(
  counts: Readonly<Record<string, number>> = {}
): Record<string, number> {
  return Object.fromEntries(
    Object.entries(counts)
      .map(([key, value]) => [key, Math.floor(value / 2)] as const)
      .filter(([, value]) => value > 0)
  );
}

export function nextRotationState(
  previous: WorldRotationState | undefined,
  served: Pick<WorldEntry, "source">[]
): WorldRotationState | undefined {
  if (!served.length) {
    return undefined;
  }
  const recentOutlets: Record<string, number> = decayCounts(
    previous?.recentOutlets
  );
  const recentCategories: Record<string, number> = decayCounts(
    previous?.recentCategories
  );
  for (const item of served) {
    const { category } = outletThemes[item.source];
    recentOutlets[item.source] = Math.min(
      8,
      (recentOutlets[item.source] ?? 0) + 1
    );
    recentCategories[category] = Math.min(
      8,
      (recentCategories[category] ?? 0) + 1
    );
  }
  return { recentCategories, recentOutlets };
}

async function recordRotationState(
  scope: string | undefined,
  previous: WorldRotationState | undefined,
  served: WorldEntry[]
): Promise<void> {
  if (!scope) {
    return;
  }
  const next = nextRotationState(previous, served);
  if (!next) {
    return;
  }
  await abortable(
    cacheRedis.set(
      `asm:world:recent:${scope}:v1`,
      JSON.stringify(next),
      "EX",
      ROTATION_TTL_SECONDS
    ),
    AbortSignal.timeout(250)
  ).catch(() => null);
}
interface Window {
  keys: string[];
  expires: number;
  clusters?: Record<string, string[]>;
}
interface LocalWindow extends Window {
  scope: string;
}
interface DirectoryHead {
  id: string;
  expires: number;
  stats: Record<string, number>;
  highlights: string[];
  ranked: boolean;
}
const windows = new Map<string, LocalWindow>();
// References into the existing cursor store, never serialized viewer responses.
// A publisher edit replaces the edition and invalidates all its first pages.
const directoryHeads = new WeakMap<WorldStory[], Map<string, DirectoryHead>>();
const directoryMix = new WeakMap<WorldStory[], WorldStory[]>();
const reads = metrics
  .getMeter("asm-web")
  .createCounter("asm.world.directory.orders");
function directoryStories(stories: WorldStory[]) {
  let mixed = directoryMix.get(stories);
  if (!mixed) {
    mixed = searchWorld(stories, "all", "");
    directoryMix.set(stories, mixed);
  }
  return mixed;
}
function cacheWindow(id: string, scope: string, entry: Window) {
  if (windows.size >= 128) {
    windows.delete(windows.keys().next().value ?? "");
  }
  windows.set(id, { ...entry, scope });
}

const ttl = 1800;
function hash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function sanitizeClusters(
  value: unknown
): Record<string, string[]> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const entries: [string, string[]][] = [];
  for (const [key, list] of Object.entries(value)) {
    if (
      !/^[a-f0-9]{64}$/u.test(key) ||
      !Array.isArray(list) ||
      entries.length >= 1200
    ) {
      continue;
    }
    const outletsList = list
      .filter(
        (item): item is string =>
          typeof item === "string" && validSources.has(item)
      )
      .slice(0, 4);
    if (outletsList.length > 0) {
      entries.push([key, outletsList]);
    }
  }
  return entries.length ? Object.fromEntries(entries) : undefined;
}

async function remember(
  scope: string,
  keys: string[],
  clusters?: ReadonlyMap<string, string[]>
) {
  const id = hash([scope, keys]);
  const savedClusters = clusters
    ? sanitizeClusters(Object.fromEntries(clusters))
    : undefined;
  const entry: Window = {
    keys,
    expires: Date.now() + ttl * 1000,
    ...(savedClusters ? { clusters: savedClusters } : {}),
  };
  cacheWindow(id, scope, entry);
  await abortable(
    cacheRedis.set(`asm:world:order:${id}`, JSON.stringify(entry), "EX", ttl),
    AbortSignal.timeout(300)
  ).catch(() => null);
  return id;
}
async function resume(id: string, scope: string): Promise<Window | null> {
  const local = windows.get(id);
  if (local) {
    return local.scope === scope && local.expires > Date.now() ? local : null;
  }
  let entry: Window | undefined;
  const value = await abortable(
    cacheRedis.get(`asm:world:order:${id}`),
    AbortSignal.timeout(300)
  ).catch(() => null);
  if (value) {
    try {
      const parsed: Window = JSON.parse(value);
      if (
        Array.isArray(parsed?.keys) &&
        parsed.keys.length <= sources.length * 1500 &&
        Number.isFinite(parsed.expires) &&
        parsed.keys.every(
          (key) => typeof key === "string" && /^[a-f0-9]{64}$/u.test(key)
        )
      ) {
        const clusters = sanitizeClusters(parsed.clusters);
        entry = {
          keys: parsed.keys,
          expires: parsed.expires,
          ...(clusters ? { clusters } : {}),
        };
      }
    } catch {
      return null;
    }
  }
  if (
    !entry ||
    entry.expires <= Date.now() ||
    hash([scope, entry.keys]) !== id
  ) {
    return null;
  }
  cacheWindow(id, scope, entry);
  return entry;
}

export async function enrich(items: WorldEntry[], viewer: string) {
  if (!items.length) {
    return [];
  }
  const keys = items.map((item) => item.key);
  const hnIds = items.flatMap((item) => (item.hnId ? [item.hnId] : []));
  const [totals, saves, hnSaves] = await Promise.all([
    rawQuery<{
      key: string;
      amplifications: number;
      eddies: number;
      vote: number;
    }>(articleStateSql, [keys, viewer], {
      key: "pg/text@1",
      amplifications: "pg/int4@1",
      eddies: "pg/int4@1",
      vote: "pg/int4@1",
    }),
    prisma.orm.public.WorldBookmark.where({ userId: viewer })
      .where((row) => row.storyKey.in(keys))
      .select("storyKey")
      .all(),
    hnIds.length
      ? prisma.orm.public.HNBookmark.where({ userId: viewer })
          .where((row) => row.storyId.in(hnIds))
          .select("storyId")
          .all()
      : [],
  ]);
  const state = new Map(totals.rows.map((row) => [row.key, row]));
  return items.map((item) => ({
    ...item,
    ...state.get(item.key),
    saved: item.hnId
      ? hnSaves.some((row) => row.storyId === item.hnId)
      : saves.some((row) => row.storyKey === item.key),
  }));
}

export async function worldPage(
  stories: WorldStory[],
  opts: Options,
  cursor: string | null
): Promise<WorldPage | null> {
  const { home, context, viewer, source, query, sort } = opts;
  const category = opts.category ?? "All";
  const pinned = opts.pinned ?? [];
  const muted = opts.muted ?? [];
  const pinnedSet = new Set(pinned);
  const mutedSet = new Set(muted);
  const categoryAllowed =
    source === "all" && category !== "All"
      ? new Set(outletsInCategory(category))
      : null;
  const scope = hash([
    opts.edition ?? "1",
    viewer,
    context?.revision,
    context?.selected.id,
    context?.selected.interests,
    source,
    category,
    pinned,
    muted,
    sort,
    query,
    home,
  ]);
  const size = home ? 10 : 18;
  const [token, offsetText] = cursor?.split(".") ?? ["", "0"];
  const offset = Number(offsetText);
  const now = Date.now();
  const reusable =
    !cursor &&
    !home &&
    !query &&
    (sort === "Mixed" || sort === "Latest" || sort === "Oldest");
  const headKey = reusable
    ? hash([
        scope,
        opts.rotationScope,
        context?.preferences.avoidedTopics,
        context?.topicScope?.version,
      ])
    : "";
  const known = reusable
    ? directoryHeads.get(stories)?.get(headKey)
    : undefined;
  const cached =
    known && known.expires > now && windows.has(known.id) ? known : undefined;
  const orderToken = token || cached?.id;
  const saved = orderToken ? await resume(orderToken, scope) : null;
  const snapshot = saved && cached;
  if (reusable) {
    reads.add(1, { sort, outcome: snapshot ? "hit" : "miss" });
  }
  const previous = saved?.keys ?? null;
  if (cursor && (!previous || offset >= previous.length)) {
    return null;
  }
  // Continuations use only previously ranked keys. New arrivals cannot displace a page.
  const surface = `world:${sort}:${context?.selected.id}:${context?.revision}`;
  const trending = sort === "Trending";
  const search = !home && Boolean(query.trim());
  const checkLimit = 512;
  let filtered: WorldStory[];
  if (previous) {
    filtered = articleWindow(stories, previous, checkLimit, offset);
  } else if (home) {
    filtered = homeCandidates(stories, context, now, sort, mutedSet);
  } else {
    const base =
      !search && source === "all"
        ? directoryStories(stories)
        : searchWorld(stories, source, query);
    filtered = base.filter((item) => {
      if (source === "all" && mutedSet.has(item.source)) {
        return false;
      }
      if (categoryAllowed && !categoryAllowed.has(item.source)) {
        return false;
      }
      return true;
    });
  }
  const highlights = snapshot
    ? articleWindow(stories, snapshot.highlights)
    : [];
  const canMix =
    !previous && !home && !search && sort === "Mixed" && source === "all";
  const [opens, signals, recent, rotation] = await Promise.all([
    (cursor && !trending) || !filtered.length
      ? (Object.create(null) as Record<string, number>)
      : readOpens(snapshot ? highlights : filtered),
    viewer && filtered.length
      ? prisma.orm.public.WorldVote.where({ userId: viewer, value: -1 })
          .select("storyKey", "value")
          .all()
      : [],
    home && sort !== "Latest" && !cursor
      ? readServedIds(viewer, surface, 100)
      : [],
    canMix ? readRotationState(opts.rotationScope) : undefined,
  ]);
  const votes = new Map(signals.map((row) => [row.storyKey, row.value]));
  const coverage =
    trending && !search && filtered.length
      ? await editionTrends(
          previous
            ? stories.filter(
                (story) =>
                  (source === "all"
                    ? !mutedSet.has(story.source)
                    : story.source === source) &&
                  (!categoryAllowed || categoryAllowed.has(story.source))
              )
            : filtered,
          context,
          votes,
          now,
          home,
          async (evidence) => {
            const current: WorldStory[] = [];
            for (let i = 0; i < evidence.length; i += checkLimit) {
              const batch = evidence.slice(i, i + checkLimit);
              // oxlint-disable-next-line no-await-in-loop -- Bound concurrent Redis policy reads.
              const eligible = await eligibleWorldStories(batch, viewer);
              current.push(...eligible);
            }
            return current;
          }
        )
      : undefined;
  const rawCandidates = scoreArticles(
    filtered,
    context,
    opens,
    votes,
    now,
    home,
    new Set(recent),
    sort,
    search,
    coverage
  );
  if (home && !previous && sort === "Mixed" && pinnedSet.size) {
    for (const row of rawCandidates) {
      if (pinnedSet.has(row.post.item.source)) {
        row.score *= 1.5;
      }
    }
  }
  // Ensure every outlet (especially weekly magazines and pinned sources) enters
  // the mixer head instead of being starved by high-volume wires.
  let mixLimit = 384;
  let candidates = rawCandidates;
  if (search && sort === "Mixed") {
    const relevanceOrder = new Map(
      filtered.map((item, index) => [item.key, index])
    );
    candidates = rawCandidates.toSorted(
      (a, b) =>
        (relevanceOrder.get(a.post.id) ?? Number.MAX_SAFE_INTEGER) -
        (relevanceOrder.get(b.post.id) ?? Number.MAX_SAFE_INTEGER)
    );
  } else if (canMix) {
    const reserved = new Set<string>();
    const perOutlet = new Map<Outlet, number>();
    const reservedRows: typeof rawCandidates = [];
    for (const row of rawCandidates) {
      const outlet = row.post.item.source;
      const cap = pinnedSet.has(outlet) ? 24 : 12;
      const used = perOutlet.get(outlet) ?? 0;
      if (used < cap) {
        perOutlet.set(outlet, used + 1);
        reserved.add(row.post.id);
        reservedRows.push(row);
      }
    }
    mixLimit = Math.max(mixLimit, reservedRows.length);
    candidates = [
      ...reservedRows,
      ...rawCandidates.filter((row) => !reserved.has(row.post.id)),
    ];
  }
  // Apply current policy before diversifying the head. Leave the rest as keys
  // only, and verify them when requested instead of issuing 24k Redis reads.
  const head =
    !previous && !search && (sort === "Mixed" || trending)
      ? Math.min(canMix ? mixLimit : 1200, candidates.length)
      : 0;
  const items = candidates.map((row) => row.post.item);
  // Rechecking a pinned order must not choose a different prefix by score.
  let sorted = items;
  if (previous) {
    sorted = articleWindow(items, previous, checkLimit, offset);
  } else if (!head && sort !== "Mixed" && sort !== "Latest") {
    sorted = sortWorld(items, sort, opens, now);
  }
  let scanned = Math.min(head || size * 2, sorted.length);
  const window = sorted.slice(0, scanned);
  const eligible = search ? window : await eligibleWorldStories(window, viewer);
  if (eligible.length < size && scanned < sorted.length) {
    const refill = sorted.slice(scanned, scanned + checkLimit);
    eligible.push(...(await eligibleWorldStories(refill, viewer)));
    scanned += refill.length;
  }
  const checked = new Set(eligible.map((story) => story.key));
  // Loopback RSS measurements favor local ranking below 512 candidates.
  const checkedPool = candidates
    .slice(0, head ? scanned : 0)
    .filter((row) => checked.has(row.post.id));
  const pool =
    home && sort === "Mixed" && !previous
      ? balancePublishers(checkedPool)
      : checkedPool;
  const diversity = articleDiversity(home);
  const useWorldMixer = canMix && pool.length > 0;
  let clusters = new Map<string, string[]>(
    saved?.clusters ? Object.entries(saved.clusters) : []
  );
  let orderedHead: (typeof pool)[number]["post"][];
  if (useWorldMixer) {
    const mixCandidates = pool.map((row) => {
      const { item } = row.post;
      const opened = opens[item.key] ?? 0;
      const hn = item.source === "hackernews" && item.hnId;
      const engagement = Math.max(
        opened,
        hn ? (item.points ?? 0) + (item.comments ?? 0) : 0
      );
      const rawTags = row.post.semanticTags;
      const semanticTags =
        rawTags.length >= 2
          ? rawTags.slice(0, 2)
          : [...rawTags, ...keywordTopicKeys(item.title, 2 - rawTags.length)];
      const pinBoost = pinnedSet.has(item.source) ? 1.5 : 0;
      return {
        ageHours: Math.max(0, now - item.published) / 3_600_000,
        baseScore: row.score + pinBoost,
        category: outletThemes[item.source].category,
        engagement: Math.log1p(Math.max(0, engagement)),
        hasImage: Boolean(item.image),
        hasSummary: item.summary.trim().length >= 40,
        post: { ...row.post, semanticTags },
        simhash: headlineSimhash(item.title),
      };
    });
    clusters = findWorldClusters(mixCandidates);
    orderedHead = await scheduleWorldMix(mixCandidates, diversity, rotation);
  } else {
    orderedHead =
      pool.length < 512
        ? rankSnapshot(pool, diversity)
        : await scheduleRanking(pool, diversity);
  }
  if (home && sort === "Mixed" && !previous) {
    orderedHead = freshPublisherOrder(orderedHead, now);
  }
  const ordered = [
    ...(head ? orderedHead.map((row) => row.item) : eligible),
    ...sorted.slice(scanned),
  ];
  const byKey = new Map(eligible.map((item) => [item.key, item]));
  // A fully suppressed prefix still needs a positive cursor offset.
  const emptyPrefix = !previous && !eligible.length && ordered.length > 0;
  const keys =
    previous ?? (emptyPrefix ? sorted : ordered).map((item) => item.key);
  // Missing keys cost no policy reads. Advance only over the hydrated range,
  // retaining the first unchecked key for the next cursor.
  let stop = eligible.length;
  if (previous) {
    stop =
      filtered.length === checkLimit
        ? previous.indexOf(filtered[checkLimit - 1].key, offset) + 1
        : previous.length;
  }
  let end = emptyPrefix ? scanned : offset;
  const page: WorldEntry[] = [];
  while (end < stop && page.length < size) {
    const item = byKey.get(keys[end]);
    end += 1;
    if (item) {
      page.push(item);
    }
  }
  const orderId =
    token ||
    snapshot?.id ||
    (end < keys.length || (reusable && keys.length)
      ? remember(scope, keys, clusters)
      : "");
  if (home && !cursor && !opts.live) {
    getWebLogger()?.info(
      {
        event: "world.home.coverage",
        sort,
        retrieved: filtered.length,
        ranked: rawCandidates.length,
        outletsRetrieved: new Set(filtered.map((story) => story.source)).size,
        outletsRanked: new Set(rawCandidates.map((row) => row.post.item.source))
          .size,
        outletsEligible: new Set(eligible.map((story) => story.source)).size,
        outletsDelivered: new Set(page.map((story) => story.source)).size,
      },
      "Home publisher coverage"
    );
    homeCoverage.record(new Set(filtered.map((story) => story.source)).size, {
      sort,
      stage: "retrieved",
    });
    homeCoverage.record(new Set(eligible.map((story) => story.source)).size, {
      sort,
      stage: "eligible",
    });
    homeCoverage.record(new Set(page.map((story) => story.source)).size, {
      sort,
      stage: "page",
    });
  }
  const hydrated = home ? await enrich(page, viewer) : page;
  const [statuses, id] = await Promise.all([
    worldImageStatuses(hydrated),
    orderId,
    useWorldMixer && !opts.live
      ? recordRotationState(opts.rotationScope, rotation, hydrated)
      : undefined,
  ]);
  const result: WorldPage = {
    stories: hydrated.map((item, index) => {
      const others = (clusters.get(item.key) ?? [])
        .filter((outlet): outlet is Outlet => validSources.has(outlet))
        .slice(0, 4);
      return {
        ...publicStory(item),
        ...(others.length ? { alsoCoveredBy: others } : {}),
        imageStatus: statuses[index],
        profileRevision: context?.revision,
      };
    }),
    opens: {},
    total: keys.length,
    nextCursor: end < keys.length ? `${id}.${end}` : null,
  };
  if (home && sort !== "Latest" && !opts.live && viewer) {
    await recordServedIds(
      viewer,
      surface,
      result.stories.map((item) => item.key)
    );
  }
  if (!home && !cursor) {
    let popular: WorldStory[];
    let stats: Record<string, number>;
    let ranked: boolean;
    if (snapshot) {
      // Recheck the sidebar under the same viewer, vote and editorial policy
      // as the page. Cached counts are short-lived and contain no story text.
      const valid = new Set(
        scoreArticles(
          highlights,
          context,
          opens,
          votes,
          now,
          false,
          new Set(),
          sort
        ).map((row) => row.post.id)
      );
      popular = highlights.filter((item) => valid.has(item.key));
      ({ stats, ranked } = snapshot);
    } else {
      const overview = worldStats(ordered, source, opens, now);
      popular = overview.popular.slice(0, 20);
      ({ stats } = overview);
      ranked = overview.ranked.length > 0;
      if (reusable && id) {
        const heads =
          directoryHeads.get(stories) ?? new Map<string, DirectoryHead>();
        if (heads.size >= 128) {
          heads.delete(heads.keys().next().value ?? "");
        }
        heads.set(headKey, {
          id,
          expires: now + 60_000,
          stats,
          highlights: popular.map((story) => story.key),
          ranked,
        });
        directoryHeads.set(stories, heads);
      }
    }
    const visible =
      search || popular.every((item) => checked.has(item.key))
        ? popular
        : await eligibleWorldStories(popular, viewer);
    result.overview = {
      stats: { ...stats },
      popular: visible.slice(0, 10).map(publicStory),
      ranked,
    };
    result.opens = Object.fromEntries(
      result.overview.popular.map((item) => [item.key, opens[item.key] ?? 0])
    );
  }
  return result;
}
