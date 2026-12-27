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
  headlineSimhash,
  rankSnapshot,
} from "@asm/protocols/discovery";
import { searchWorld, sortWorld, worldStats } from "@asm/ui/lib/world-filters";
import type { WorldSort } from "@asm/ui/lib/world-filters";
import { outletThemes } from "@asm/ui/lib/world-stories";
import type {
  Outlet,
  WorldEntry,
  WorldPage,
  WorldStory,
} from "@asm/ui/lib/world-stories";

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
  homeCandidates,
  scoreArticles,
  articleDiversity,
} from "./ranking";
import { publicStory } from "./stories";
import { worldImageStatuses } from "./thumbnails";

interface Options {
  source: Outlet | "all";
  sort: WorldSort;
  query: string;
  home: boolean;
  viewer: string;
  context?: NetworkFeedContext;
  live?: boolean;
}
interface Window {
  keys: string[];
  expires: number;
}
const windows = new Map<string, Window>();
const ttl = 1800;
function hash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function remember(scope: string, keys: string[]) {
  const id = hash([scope, keys]);
  const entry = { keys, expires: Date.now() + ttl * 1000 };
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
async function resume(id: string, scope: string) {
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
          entry = parsed;
        }
      } catch {
        return null;
      }
    }
  }
  return entry && entry.expires > Date.now() && hash([scope, entry.keys]) === id
    ? entry.keys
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
  const scope = hash([
    viewer,
    context?.revision,
    context?.selected.id,
    context?.selected.interests,
    source,
    sort,
    query,
    home,
  ]);
  const size = home ? 10 : 18;
  const [token, offsetText] = cursor?.split(".") ?? ["", "0"];
  const offset = Number(offsetText);
  const previous = cursor ? await resume(token, scope) : null;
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
    filtered = homeCandidates(stories, context, now, sort);
  } else {
    filtered = searchWorld(stories, source, query);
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
  const candidates = scoreArticles(
    filtered,
    context,
    opens,
    votes,
    now,
    home,
    new Set(recent),
    sort,
    search
  );
  // Apply current policy before diversifying the head. Leave the rest as keys
  // only, and verify them when requested instead of issuing 24k Redis reads.
  const head =
    !previous && (sort === "Mixed" || trending)
      ? Math.min(1200, candidates.length)
      : 0;
  const items = candidates.map((row) => row.post.item);
  const sorted = previous || head ? items : sortWorld(items, sort, opens, now);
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
  let orderedHead: typeof pool extends (infer U)[]
    ? U extends { post: infer P }
      ? P[]
      : never
    : never;
  if (sort === "Mixed" && source === "all" && pool.length > 0) {
    const mixCandidates = pool.map((row) => {
      const { item } = row.post;
      const opened = opens[item.key] ?? 0;
      const hn = item.source === "hackernews" && item.hnId;
      const engagement = Math.max(
        opened,
        hn ? (item.points ?? 0) + (item.comments ?? 0) : 0
      );
      return {
        ageHours: Math.max(0, now - item.published) / 3_600_000,
        baseScore: row.score,
        category: outletThemes[item.source].category,
        engagement: Math.log1p(Math.max(0, engagement)),
        hasImage: Boolean(item.image),
        hasSummary: item.summary.trim().length >= 40,
        post: row.post,
        simhash: headlineSimhash(item.title),
      };
    });
    orderedHead = await scheduleWorldMix(mixCandidates, diversity);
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
  const id = token || (end < keys.length ? await remember(scope, keys) : "");
  const hydrated = home ? await enrich(page, viewer) : page;
  const statuses = await worldImageStatuses(hydrated);
  const result: WorldPage = {
    stories: hydrated.map((item, index) => ({
      ...publicStory(item),
      imageStatus: statuses[index],
      profileRevision: context?.revision,
    })),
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
