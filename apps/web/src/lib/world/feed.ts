import { cacheRedis, enqueueWorldPromotions } from "@asm/db";
import {
  abortable,
  maxFeedHistoryMs,
  createRedisReadStore,
  waitForReadRetry,
} from "@asm/protocols/discovery";
import type { SharedReadStore } from "@asm/protocols/discovery";
import { uniqueArticles } from "@asm/ui/lib/world-stories";

import { getWebLogger } from "@/lib/otel";

import { parseFeed } from "./parser";
import { worldPromotionPost } from "./promotion";
import { sections } from "./sections";
import { boundedStories, sources } from "./stories";
import type { Outlet, WorldStory } from "./stories";

// Estimate cadence from the last issue. Cap slow-feed backoff so a quiet
// publisher can still break a story. Publisher cache directives take priority.
export function issueInterval(times: number[], section: boolean, now: number) {
  const recent = [...new Set(times.filter((time) => time > 0 && time <= now))]
    .toSorted((a, b) => b - a)
    .slice(0, 12);
  const floor = section ? 300_000 : 120_000;
  if (recent.length < 3) {
    return section ? 600_000 : 180_000;
  }
  const gaps = recent
    .slice(1)
    .map((time, index) => recent[index] - time)
    .toSorted((a, b) => a - b);
  const cadence = gaps[Math.floor(gaps.length / 2)];
  return Math.max(
    floor,
    Math.min(section ? 1_200_000 : 300_000, Math.round(cadence / 4))
  );
}

const urls = {
  guardian: "https://www.theguardian.com/world/rss",
  toi: "https://timesofindia.indiatimes.com/rssfeedstopstories.cms",
  verge: "https://www.theverge.com/rss/index.xml",
  wired: "https://www.wired.com/feed/rss",
  insider: "https://feeds.businessinsider.com/custom/all",
  wsj: "https://feeds.content.dowjones.io/public/rss/RSSMarketsMain",
  ign: "https://feeds.feedburner.com/ign/articles",
  animecorner: "https://animecorner.me/feed/",
  anitrendz: "https://anitrendz.net/news/feed/",
  anime: "https://www.animenewsnetwork.com/news/rss.xml?ann-edition=us",
  eurogamer: "https://www.eurogamer.net/feed",
  variety: "https://variety.com/feed/",
  atlantic: "https://www.theatlantic.com/feed/all/",
  bbc: "https://feeds.bbci.co.uk/news/world/rss.xml",
  nasa: "https://www.nasa.gov/feed/",
  science: "https://www.sciencedaily.com/rss/all.xml",
  lobsters: "https://lobste.rs/rss",
  hackernews: "https://hnrss.org/frontpage",
  arstechnica: "https://feeds.arstechnica.com/arstechnica/index",
  mittech: "https://www.technologyreview.com/feed/",
  quanta: "https://www.quantamagazine.org/feed/",
  dezeen: "https://www.dezeen.com/feed/",
  colossal: "https://www.thisiscolossal.com/feed/",
  pitchfork: "https://pitchfork.com/feed/feed-news/rss",
  bandcamp: "https://daily.bandcamp.com/feed",
  lithub: "https://lithub.com/feed/",
  aeon: "https://aeon.co/feed.rss",
  atlasobscura: "https://www.atlasobscura.com/feeds/latest",
  thehindu: "https://www.thehindu.com/news/national/feeder/default.rss",
  npr: "https://feeds.npr.org/1001/rss.xml",
  grist: "https://grist.org/feed/",
  petapixel: "https://petapixel.com/feed/",
  krebs: "https://krebsonsecurity.com/feed/",
  bbcsport: "https://feeds.bbci.co.uk/sport/rss.xml",
};

interface Snapshot {
  stories: WorldStory[];
  checked: number;
  refresh: number;
  failures: number;
  headers: Record<string, string>;
}

async function readXml(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error("Empty feed");
  }
  const decoder = new TextDecoder();
  let xml = "";
  let bytes = 0;
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- Read sequentially so the byte limit applies before buffering more data.
    const chunk = await reader.read();
    if (chunk.done) {
      return xml + decoder.decode();
    }
    bytes += chunk.value.length;
    if (bytes > 3_000_000) {
      reader.cancel().catch(() => null);
      throw new Error("Oversized feed");
    }
    xml += decoder.decode(chunk.value, { stream: true });
  }
}

async function refresh(
  source: Outlet,
  previous: Snapshot,
  request: FeedRequest,
  url: string
) {
  let retryAt = 0;
  const start = Date.now();
  let status = 0;
  let stage = "request";
  try {
    const signal = AbortSignal.timeout(6500);
    const fetchIssue = (address: string) =>
      request(address, {
        cache: "no-store",
        redirect: "error",
        headers: {
          ...(address === url ? previous.headers : {}),
          Accept:
            "application/rss+xml,application/atom+xml,application/xml,text/xml,*/*;q=0.1",
          "User-Agent": "Asocialmedia/1.0 (+https://asocialmedia.cc)",
        },
        signal,
      });
    let response = await fetchIssue(url);
    let alternate = false;
    const address = new URL(url);
    if (
      [502, 503, 504].includes(response.status) &&
      !response.headers.has("retry-after") &&
      address.searchParams.has("count")
    ) {
      // The same section can still serve its default issue when the larger
      // requested page hits an upstream gateway limit.
      await response.body?.cancel();
      address.searchParams.delete("count");
      alternate = true;
      response = await fetchIssue(address.href);
    }
    const html = /^\s*(?:<!doctype html\b|<html\b)/iu;
    const body = (result: Response) => {
      ({ status } = result);
      stage = result.ok ? "read" : "request";
      return result.ok ? readXml(result) : "";
    };
    let xml = await body(response);
    if (
      !alternate &&
      html.test(xml) &&
      !response.headers.has("retry-after") &&
      address.pathname.endsWith("/feed")
    ) {
      // Retry only the publisher's own directory form. Never follow an
      // address embedded in an HTML response or accept it as feed content.
      address.pathname += "/";
      alternate = true;
      response = await fetchIssue(address.href);
      xml = await body(response);
    }
    const checked = Date.now();
    const maxAge = Number(
      /(?:^|,)\s*max-age=(?<seconds>\d+)/i.exec(
        response.headers.get("cache-control") ?? ""
      )?.groups?.seconds ?? 0
    );
    const interval = Math.max(
      source === "lobsters"
        ? 7_200_000
        : issueInterval(
            previous.stories.map((item) => item.published ?? 0),
            url !== urls[source],
            checked
          ),
      Math.min(day, maxAge * 1000)
    );
    const next = {
      ...previous,
      checked,
      failures: 0,
      refresh: checked + interval,
    };
    if (response.status === 304 && previous.stories.length) {
      return next;
    }
    if (!response.ok) {
      const retry = response.headers.get("retry-after");
      if (retry) {
        retryAt = /^\d+$/.test(retry)
          ? checked + Number(retry) * 1000
          : Date.parse(retry) || 0;
      }
      await response.body?.cancel();
      throw new Error("Feed unavailable");
    }
    if (html.test(xml)) {
      stage = "html";
      throw new Error("Publisher returned an HTML page");
    }
    stage = "parse";
    const stories = parseFeed(source, xml);
    if (!stories.length) {
      throw new Error("No valid stories");
    }
    const headers: Record<string, string> = {};
    const etag = response.headers.get("etag");
    const modified = response.headers.get("last-modified");
    if (etag && !alternate) {
      headers["If-None-Match"] = etag;
    }
    if (modified && !alternate) {
      headers["If-Modified-Since"] = modified;
    }
    if (alternate) {
      getWebLogger()?.info(
        { event: "world.publisher.recovered", source, count: stories.length },
        "Recovered publisher edition"
      );
    }
    // Keep earlier issues after they leave the publisher’s short RSS window.
    const older = previous.stories.filter(
      (item) => item.published && checked - item.published <= maxFeedHistoryMs
    );
    return {
      ...next,
      headers,
      stories: boundedStories(
        uniqueArticles([...stories, ...older]),
        1000,
        checked
      ),
    };
  } catch {
    getWebLogger()?.warn(
      {
        event: "world.publisher.failure",
        source,
        section: sections[source]?.indexOf(url) ?? -1,
        durationMs: Date.now() - start,
        stage,
        status,
        retained: previous.stories.length,
        failures: previous.failures + 1,
      },
      "Publisher refresh failed"
    );
    const delay = Math.min(3_600_000, 60_000 * 2 ** previous.failures);
    return {
      ...previous,
      failures: previous.failures + 1,
      refresh: Math.max(
        Date.now() + delay,
        Math.min(retryAt, Date.now() + day)
      ),
    };
  }
}

type FeedRequest = (
  url: string,
  options: RequestInit
) => Promise<Response> | Response;

const day = 86_400_000;

function snapshotKey(source: Outlet, url: string) {
  return `asm:world:v4:{${source}}:${url}`;
}

function bounded<T>(work: Promise<T>) {
  return abortable(work, AbortSignal.timeout(300));
}

// Share snapshots and backoff across web replicas. Keep the local reader usable during Redis outages.
async function sharedRefresh(
  source: Outlet,
  local: Snapshot,
  request: FeedRequest,
  url: string,
  store?: SharedReadStore,
  onPublish?: (stories: WorldStory[]) => Promise<void>,
  restore?: (snapshot: Snapshot) => void
) {
  if (!store) {
    return refresh(source, local, request, url);
  }
  const key = snapshotKey(source, url);
  const owner = crypto.randomUUID();
  let previous = local;
  const deadline = AbortSignal.timeout(7500);
  try {
    // oxlint-disable no-await-in-loop -- Wait for the current lease owner on a cold start.
    for (;;) {
      const cached = await bounded(store.get(key));
      if (cached) {
        const snapshot = JSON.parse(cached) as Snapshot;
        if (snapshot.refresh > previous.refresh) {
          previous = snapshot;
          restore?.(snapshot);
        }
        if (previous.refresh > Date.now()) {
          return previous;
        }
      }
      if (await bounded(store.claim(key, owner, 9000))) {
        // A previous owner can publish between the first read and the claim.
        const published = await bounded(store.get(key));
        if (published) {
          const snapshot = JSON.parse(published) as Snapshot;
          if (snapshot.refresh > Date.now()) {
            await bounded(store.release(key, owner)).catch(() => null);
            return snapshot;
          }
        }
        break;
      }
      if (previous.stories.length) {
        return { ...previous, refresh: Date.now() + 5000 };
      }
      await waitForReadRetry(200, deadline);
    }
    // oxlint-enable no-await-in-loop
  } catch {
    if (deadline.aborted) {
      return {
        ...previous,
        failures: previous.failures + 1,
        refresh: Date.now() + 5000,
      };
    }
    return refresh(source, previous, request, url);
  }
  const next = await refresh(source, previous, request, url);
  const published = await bounded(
    store.commit(key, owner, JSON.stringify(next), maxFeedHistoryMs + day)
  ).catch(() => null);
  if (published === false) {
    const winner = await bounded(store.get(key)).catch(() => null);
    return winner ? (JSON.parse(winner) as Snapshot) : previous;
  }
  // Only the publisher holding the Redis lease enqueues work. A queue outage
  // must not discard an otherwise healthy issue or block the feed response.
  if (
    published &&
    !next.failures &&
    onPublish &&
    next.stories !== previous.stories
  ) {
    void onPublish(next.stories.slice(0, 128)).catch(() => {
      getWebLogger()?.warn(
        { event: "world.publisher.enqueue_failed", source },
        "Publisher promotion checks deferred"
      );
    });
  }
  return next;
}

type Schedule = (callback: () => Promise<void>) => void;

export function createReader(
  request: FeedRequest,
  store?: SharedReadStore,
  onPublish?: (stories: WorldStory[]) => Promise<void>
) {
  const cache = new Map<string, Snapshot>();
  const pending = new Map<string, Promise<Snapshot>>();
  function readEdition(
    source: Outlet,
    schedule?: Schedule,
    url = urls[source]
  ) {
    const previous = cache.get(url) ?? {
      stories: [],
      checked: 0,
      refresh: 0,
      headers: {},
      failures: 0,
    };
    if (previous.refresh > Date.now()) {
      return previous;
    }
    const usable =
      schedule &&
      previous.stories.length > 0 &&
      Date.now() - previous.checked < day;
    const loading = pending.get(url);
    if (loading) {
      return usable ? previous : loading;
    }
    const update = sharedRefresh(
      source,
      previous,
      request,
      url,
      store,
      onPublish,
      (snapshot) => cache.set(url, snapshot)
    )
      .then((snapshot) => {
        cache.set(url, snapshot);
        return snapshot;
      })
      .finally(() => pending.delete(url));
    pending.set(url, update);
    if (usable) {
      schedule(async () => {
        await update;
      });
      return previous;
    }
    return update;
  }
  return Object.assign(readEdition, {
    current: (source: Outlet) => cache.get(urls[source]),
    pending: (source: Outlet) => pending.has(urls[source]),
  });
}

const missing: Snapshot = {
  checked: 0,
  refresh: 0,
  failures: 1,
  headers: {},
  stories: [],
};

// Public requests use each available edition immediately. A cold replica waits
// briefly for Redis, then lets slow publishers finish after the response.
export async function readMainEditions(
  reader: ReturnType<typeof createReader>,
  schedule?: Schedule,
  restore = false
) {
  const reads = sources.map((source) => reader(source, schedule));
  if (!schedule || !reads.some((read) => read instanceof Promise)) {
    return Promise.all(reads);
  }
  const complete = Promise.all(reads);
  const available = () =>
    sources.some((source) => {
      const snapshot = reader.current(source);
      return snapshot?.stories.length && Date.now() - snapshot.checked < day;
    });
  // A cursor or missing key may belong to a different replica's edition.
  // Give pending shared reads a bounded chance to complete even on a warm hit.
  if (restore || !available()) {
    const ready = await abortable(complete, AbortSignal.timeout(300)).catch(
      () => null
    );
    if (ready) {
      return ready;
    }
    if (!available()) {
      // A genuinely empty cache needs a first issue. Return as soon as any
      // publisher succeeds, even if every other request is still pending.
      const first = Promise.any(
        reads.map(async (read) => {
          const snapshot = await read;
          if (
            !snapshot.stories.length ||
            Date.now() - snapshot.checked >= day
          ) {
            throw new Error("Empty edition");
          }
        })
      );
      await abortable(first, AbortSignal.timeout(1200)).catch(() => null);
    }
  }
  schedule(async () => {
    await complete;
  });
  return sources.map((source) => {
    const snapshot = reader.current(source);
    if (
      reader.pending(source) &&
      (!snapshot?.stories.length || Date.now() - snapshot.checked >= day)
    ) {
      return missing;
    }
    return snapshot ?? missing;
  });
}

const store = createRedisReadStore(cacheRedis);
const read = createReader(fetch, store, (stories) =>
  enqueueWorldPromotions(stories.map(worldPromotionPost))
);

// Refresh at most four publishers at once and read each publisher's feeds
// sequentially. A failing section cannot evict a healthy edition.
export function sectionReader(
  reader: ReturnType<typeof createReader>,
  catalog = sections,
  shared?: SharedReadStore
) {
  const editions = new Map<Outlet, Snapshot[]>();
  let pending: Promise<void> | undefined;
  let next = 0;
  let restored: Promise<void> | undefined;
  // A new process can serve bookmarks, actions and cursors for section stories
  // immediately from Redis without waiting for the first publisher refresh.
  async function restore() {
    if (!shared) {
      return;
    }
    await Promise.all(
      sources.map(async (source) => {
        const sectionUrls = catalog[source];
        if (!sectionUrls) {
          return;
        }
        const snapshots = await Promise.all(
          sectionUrls.map(async (url) => {
            try {
              const serialized = await bounded(
                shared.get(snapshotKey(source, url))
              );
              return serialized ? (JSON.parse(serialized) as Snapshot) : null;
            } catch {
              return null;
            }
          })
        );
        editions.set(
          source,
          snapshots.filter((entry): entry is Snapshot => Boolean(entry))
        );
      })
    );
  }
  async function update() {
    const queue = sources.filter((source) => catalog[source]?.length);
    async function worker() {
      while (queue.length) {
        const source = queue.shift();
        if (!source) {
          return;
        }
        const snapshots: Snapshot[] = [];
        for (const url of catalog[source] ?? []) {
          // oxlint-disable-next-line no-await-in-loop -- One upstream request at a time per publisher.
          const snapshot = await reader(source, undefined, url);
          snapshots.push(snapshot);
        }
        editions.set(source, snapshots);
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker));
  }
  return async (schedule?: Schedule, wait = false) => {
    restored ??= restore();
    await restored;
    if (Date.now() >= next && !pending) {
      const task = async () => {
        if (Date.now() < next) {
          return;
        }
        pending ??= update().finally(() => {
          pending = undefined;
          next = Date.now() + 60_000;
        });
        await pending;
      };
      if (schedule) {
        schedule(task);
      } else if (wait) {
        await task();
      } else {
        void task().catch(() => null);
      }
    }
    if (wait && pending) {
      await pending;
    }
    return editions;
  };
}
const supplement = sectionReader(read, sections, store);

// Preserve a small number of current leads from each edition. A wire's
// busiest day can otherwise expel a weekly section before topic matching.
export function mergeWorldEditions(issues: WorldStory[][], now: number) {
  const ordered = uniqueArticles(issues.flat()).toSorted(
    (a, b) => b.published - a.published
  );
  const limit = 1500;
  if (ordered.length <= limit) {
    return ordered;
  }
  const leads = new Set(
    issues.flatMap((issue) =>
      issue
        .filter(
          (story) =>
            story.published >= now - maxFeedHistoryMs && story.published <= now
        )
        .slice(0, 4)
        .map((story) => story.key)
    )
  );
  const chosen = new Set(
    boundedStories(
      [
        ...ordered.filter((story) => leads.has(story.key)),
        ...ordered.filter((story) => !leads.has(story.key)),
      ],
      limit,
      now
    )
  );
  return ordered.filter((story) => chosen.has(story));
}
// A 304 or section poll can renew a snapshot without changing any articles.
// Keep the immutable edition (and its indexes) until an issue changes or ages out.
export function createWorldInventory() {
  const merged = new Map<
    Outlet,
    { issues: WorldStory[][]; stories: WorldStory[] }
  >();
  let combined:
    | { editions: WorldStory[][]; stories: WorldStory[]; expires: number }
    | undefined;
  function update(
    snapshots: Snapshot[],
    extra: Map<Outlet, Snapshot[]>,
    now = Date.now()
  ) {
    let expires = now + 60_000;
    const editions = snapshots.map((main, index) => {
      const source = sources[index];
      const issues: WorldStory[][] = [];
      for (const snapshot of [main, ...(extra.get(source) ?? [])]) {
        if (snapshot.checked + day > now && snapshot.stories.length) {
          expires = Math.min(expires, snapshot.checked + day);
          issues.push(snapshot.stories);
        }
      }
      const previous = merged.get(source);
      if (
        previous &&
        previous.issues.length === issues.length &&
        issues.every((issue, i) => issue === previous.issues[i])
      ) {
        return previous.stories;
      }
      const stories = mergeWorldEditions(issues, now);
      merged.set(source, { issues, stories });
      return stories;
    });
    if (
      !combined ||
      editions.length !== combined.editions.length ||
      editions.some((items, i) => combined?.editions[i] !== items)
    ) {
      combined = { editions, stories: editions.flat(), expires };
    } else {
      combined.expires = expires;
    }
    return combined.stories;
  }
  function current(now = Date.now()): WorldStory[] {
    return combined && combined.expires > now ? combined.stories : [];
  }
  return { update, current };
}

const inventory = createWorldInventory();
export function currentWorldStories(): WorldStory[] {
  return inventory.current();
}

export async function worldFeed(
  schedule?: Schedule,
  wait: boolean | "restore" = false
) {
  const [snapshots, extra] = await Promise.all([
    readMainEditions(
      read,
      wait === true ? undefined : schedule,
      wait === "restore"
    ),
    supplement(schedule, wait === true),
  ]);
  return {
    stories: inventory.update(snapshots, extra),
    restoring: snapshots.includes(missing),
    delayed: sources.filter((_, index) => snapshots[index].failures > 0),
  };
}
