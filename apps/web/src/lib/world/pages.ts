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

import type { NetworkFeedContext } from "@/lib/recommendations/network-context";
import {
  readServedIds,
  recordServedIds,
} from "@/lib/recommendations/served-set";

import articleStateSql from "./article-state.sql" with { type: "text" };
import { eligibleWorldStories } from "./eligibility";
import { readOpens } from "./opens";
import {
  articleWindow,
  editionTrends,
  homeCandidates,
  scoreArticles,
  articleDiversity,
} from "./ranking";
import { publicStory } from "./stories";
import { worldImageStatuses } from "./thumbnails";

interface Options {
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
const windows = new Map<string, Window>();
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
  if (windows.size >= 128) {
    windows.delete(windows.keys().next().value ?? "");
  }
  windows.set(id, entry);
  await abortable(
    cacheRedis.set(`asm:world:order:${id}`, JSON.stringify(entry), "EX", ttl),
    AbortSignal.timeout(300)
  ).catch(() => null);
  return id;
}
async function resume(id: string, scope: string): Promise<Window | null> {
  let entry = windows.get(id);
  if (!entry) {
    const value = await abortable(
      cacheRedis.get(`asm:world:order:${id}`),
      AbortSignal.timeout(300)
    ).catch(() => null);
    if (value) {
      try {
        const parsed: Window = JSON.parse(value);
        if (
          Array.isArray(parsed?.keys) &&
          parsed.keys.length <= 24_000 &&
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
  }
  return entry && entry.expires > Date.now() && hash([scope, entry.keys]) === id
    ? entry
    : null;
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
  const saved = cursor ? await resume(token, scope) : null;
  const previous = saved?.keys ?? null;
  if (cursor && (!previous || offset >= previous.length)) {
    return null;
  }
  // Continuations use only previously ranked keys. New arrivals cannot displace a page.
  const now = Date.now();
  const surface = `world:${sort}:${context?.selected.id}:${context?.revision}`;
  const trending = sort === "Trending";
  const search = !home && Boolean(query.trim());
  const checkLimit = 512;
  let filtered: WorldStory[];
  if (previous) {
    filtered = articleWindow(stories, previous.slice(offset), checkLimit);
  } else if (home) {
    filtered = homeCandidates(stories, context, now, sort, mutedSet);
  } else {
    const base = searchWorld(stories, source, query);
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
  const [opens, signals, recent] = await Promise.all([
    (cursor && !trending) || !filtered.length
      ? (Object.create(null) as Record<string, number>)
      : readOpens(filtered),
    viewer && filtered.length
      ? prisma.orm.public.WorldVote.where({ userId: viewer, value: -1 })
          .select("storyKey", "value")
          .all()
      : [],
    home && sort !== "Latest" && !cursor
      ? readServedIds(viewer, surface, 100)
      : [],
  ]);
  const votes = new Map(signals.map((row) => [row.storyKey, row.value]));
  const coverage =
    trending && !search
      ? editionTrends(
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
          home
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
  // the 1200-item mixer head slice instead of being starved by high-volume wires.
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
  } else if (!home && !previous && sort === "Mixed" && source === "all") {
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
    candidates = [
      ...reservedRows,
      ...rawCandidates.filter((row) => !reserved.has(row.post.id)),
    ];
  }
  // Apply current policy before diversifying the head. Leave the rest as keys
  // only, and verify them when requested instead of issuing 24k Redis reads.
  const head =
    !previous && !search && (sort === "Mixed" || trending)
      ? Math.min(1200, candidates.length)
      : 0;
  const items = candidates.map((row) => row.post.item);
  const sorted =
    previous || head || (search && sort === "Mixed")
      ? items
      : sortWorld(items, sort, opens, now);
  let scanned = Math.min(head || checkLimit, sorted.length);
  const window = sorted.slice(0, scanned);
  const eligible = search ? window : await eligibleWorldStories(window, viewer);
  if (eligible.length < size && scanned < sorted.length) {
    const refill = sorted.slice(scanned, scanned + checkLimit);
    eligible.push(...(await eligibleWorldStories(refill, viewer)));
    scanned += refill.length;
  }
  const checked = new Set(eligible.map((story) => story.key));
  // Loopback RSS measurements favor local ranking below 512 candidates.
  const pool = candidates
    .slice(0, head ? scanned : 0)
    .filter((row) => checked.has(row.post.id));
  const diversity = articleDiversity(home);
  const useWorldMixer =
    !home && !search && sort === "Mixed" && source === "all" && pool.length > 0;
  const rotation =
    useWorldMixer && !cursor && !opts.live
      ? await readRotationState(opts.rotationScope)
      : undefined;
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
  const id =
    token || (end < keys.length ? await remember(scope, keys, clusters) : "");
  if (home && !cursor && !opts.live) {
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
  const statuses = await worldImageStatuses(hydrated);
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
  if (useWorldMixer && !cursor && !opts.live) {
    await recordRotationState(opts.rotationScope, rotation, hydrated);
  }
  if (home && sort !== "Latest" && !opts.live && viewer) {
    await recordServedIds(
      viewer,
      surface,
      result.stories.map((item) => item.key)
    );
  }
  if (!home && !cursor) {
    const {
      stats,
      popular,
      ranked: top,
    } = worldStats(ordered, source, opens, now);
    const highlights = popular.slice(0, 5 * 4);
    const visible =
      search || highlights.every((item) => checked.has(item.key))
        ? highlights
        : await eligibleWorldStories(highlights, viewer);
    result.overview = {
      stats,
      popular: visible.slice(0, 10).map(publicStory),
      ranked: top.length > 0,
    };
    result.opens = Object.fromEntries(
      result.overview.popular.map((item) => [item.key, opens[item.key] ?? 0])
    );
  }
  return result;
}
