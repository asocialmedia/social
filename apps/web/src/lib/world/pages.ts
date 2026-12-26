import { createHash } from "node:crypto";

import { cacheRedis, prisma, rawQuery, scheduleRanking } from "@asm/db";
import { abortable, rankSnapshot } from "@asm/protocols/discovery";
import { searchWorld, sortWorld, worldStats } from "@asm/ui/lib/world-filters";
import type { WorldSort } from "@asm/ui/lib/world-filters";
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

import { readOpens } from "./opens";
import {
  articleWindow,
  homeCandidates,
  scoreArticles,
  articleDiversity,
} from "./ranking";
import { publicStory } from "./stories";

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
    }>(
      `
 SELECT key,
 (SELECT COUNT(*)::int FROM world_votes WHERE "storyKey"=key AND value=1) AS amplifications,
 (SELECT COUNT(*)::int FROM world_eddies e JOIN users u ON u.id=e."userId" WHERE "storyKey"=key AND NOT u.banned AND NOT EXISTS (SELECT 1 FROM blocks WHERE ("blockerId"=$2 AND "blockedId"=u.id) OR ("blockedId"=$2 AND "blockerId"=u.id))) AS eddies,
 COALESCE((SELECT value FROM world_votes WHERE "storyKey"=key AND "userId"=$2),0) AS vote
 FROM unnest($1::text[]) AS key`,
      [keys, viewer],
      {
        key: "pg/text@1",
        amplifications: "pg/int4@1",
        eddies: "pg/int4@1",
        vote: "pg/int4@1",
      }
    ),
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
  const surface = `world:${context?.selected.id}:${context?.revision}`;
  let filtered: WorldStory[];
  if (previous) {
    filtered = articleWindow(
      stories,
      previous.slice(offset, offset + size * 4)
    );
  } else if (home) {
    filtered = homeCandidates(stories, context, now);
  } else {
    filtered = searchWorld(stories, source, query);
  }
  const [opens, signals, recent] = await Promise.all([
    cursor || !filtered.length
      ? (Object.create(null) as Record<string, number>)
      : readOpens(filtered),
    viewer && filtered.length
      ? prisma.orm.public.WorldVote.where({ userId: viewer, value: -1 })
          .select("storyKey", "value")
          .all()
      : [],
    home && !cursor ? readServedIds(viewer, surface, 100) : [],
  ]);
  const votes = new Map(signals.map((row) => [row.storyKey, row.value]));
  const candidates = scoreArticles(
    filtered,
    context,
    opens,
    votes,
    now,
    home,
    new Set(recent)
  );
  // The current window is authoritative. Only a new mixed head needs a permutation.
  // Rank the bounded head once, then preserve every remaining article for later pages.
  const head =
    !previous && sort === "Mixed" ? Math.min(1200, candidates.length) : 0;
  // Loopback RSS measurements favor local ranking below 512 candidates.
  const pool = candidates.slice(0, head);
  const diversity = articleDiversity(home);
  const orderedHead =
    pool.length < 512
      ? rankSnapshot(pool, diversity)
      : await scheduleRanking(pool, diversity);
  const ranked = [
    ...orderedHead.map((row) => row.item),
    ...candidates.slice(head).map((row) => row.post.item),
  ];
  const ordered = previous
    ? ranked
    : sortWorld(ranked, sort, opens, Date.now());
  const byKey = new Map(ordered.map((item) => [item.key, item]));
  const keys = previous ?? ordered.map((item) => item.key);
  let end = offset;
  const page: WorldEntry[] = [];
  while (end < keys.length && page.length < size && end < offset + size * 4) {
    const item = byKey.get(keys[end]);
    end += 1;
    if (item) {
      page.push(item);
    }
  }
  const id = token || (end < keys.length ? await remember(scope, keys) : "");
  const result: WorldPage = {
    stories: (home ? await enrich(page, viewer) : page).map((item) => ({
      ...publicStory(item),
      profileRevision: context?.revision,
    })),
    opens: {},
    total: keys.length,
    nextCursor: end < keys.length ? `${id}.${end}` : null,
  };
  if (home && !opts.live && viewer) {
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
    } = worldStats(ordered, source, opens, Date.now());
    result.overview = {
      stats,
      popular: popular.slice(0, 5).map(publicStory),
      ranked: top.length > 0,
    };
    result.opens = Object.fromEntries(
      result.overview.popular.map((item) => [item.key, opens[item.key] ?? 0])
    );
  }
  return result;
}
