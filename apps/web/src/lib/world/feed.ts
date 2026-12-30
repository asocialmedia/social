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

import { parseFeed, webUrl } from "./parser";
import { worldPromotionPost } from "./promotion";
import { readXml, urls } from "./publisher-input";
import { releaseIssue } from "./release-issue";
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

interface Snapshot {
  stories: WorldStory[];
  checked: number;
  refresh: number;
  failures: number;
  headers: Record<string, string>;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonnegative(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function validUrl(value: unknown) {
  return typeof value === "string" && Boolean(webUrl(value));
}

function validStory(source: Outlet, item: unknown): item is WorldStory {
  if (!record(item) || item.source !== source) {
    return false;
  }
  const { media, tags } = item;
  return (
    typeof item.key === "string" &&
    /^[a-z0-9]{1,64}$/u.test(item.key) &&
    typeof item.title === "string" &&
    item.title.length > 0 &&
    item.title.length <= 400 &&
    typeof item.summary === "string" &&
    item.summary.length <= 1001 &&
    typeof item.author === "string" &&
    item.author.length <= 100 &&
    Number.isSafeInteger(item.published) &&
    Array.isArray(tags) &&
    tags.length <= 20 &&
    tags.every((tag) => typeof tag === "string" && tag.length <= 64) &&
    validUrl(item.url) &&
    (item.image === undefined || validUrl(item.image)) &&
    (item.discussion === undefined || validUrl(item.discussion)) &&
    (media === undefined ||
      (record(media) &&
        (media.kind === "video" || media.kind === "audio") &&
        validUrl(media.url))) &&
    item.imageStatus === undefined &&
    item.alsoCoveredBy === undefined &&
    (source === "hackernews"
      ? nonnegative(item.hnId) && item.hnId > 0
      : item.hnId === undefined) &&
    [item.viewCount, item.points, item.comments].every(
      (value) => value === undefined || nonnegative(value)
    )
  );
}

function validHeaders(value: unknown): value is Record<string, string> {
  return (
    record(value) &&
    Object.entries(value).every(
      ([name, header]) =>
        (name === "If-None-Match" || name === "If-Modified-Since") &&
        typeof header === "string" &&
        header.length <= 8192 &&
        !/[\r\n\0]/u.test(header)
    )
  );
}

// Only publisher data enters this cache. Visibility and image status are computed downstream.
function restoredIssue(
  source: Outlet,
  serialized: string | null
): Snapshot | null {
  if (!serialized) {
    return null;
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(serialized);
  } catch {
    return null;
  }
  if (!record(decoded)) {
    return null;
  }
  const { checked, refresh: deadline, failures, headers, stories } = decoded;
  const latest = Date.now() + 60_000;
  if (
    !nonnegative(checked) ||
    checked > latest ||
    !nonnegative(deadline) ||
    deadline > latest + day ||
    !nonnegative(failures) ||
    !validHeaders(headers) ||
    !Array.isArray(stories) ||
    stories.length > 1000 ||
    (stories.length === 0 ? failures === 0 : checked === 0) ||
    !stories.every((item: unknown): item is WorldStory =>
      validStory(source, item)
    )
  ) {
    return null;
  }
  return { checked, refresh: deadline, failures, headers, stories };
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
    const fetchIssue = (address: string, deadline = signal) =>
      request(address, {
        cache: "no-store",
        redirect: "error",
        headers: {
          ...(address === url ? previous.headers : {}),
          Accept:
            source === "bandcamp"
              ? "application/rss+xml,application/atom+xml,application/xml,text/xml"
              : "application/rss+xml,application/atom+xml,application/xml,text/xml,*/*;q=0.1",
          "User-Agent": "Asocialmedia/1.0 (+https://asocialmedia.cc)",
        },
        signal: deadline,
      });
    let alternate = false;
    const address = new URL(url);
    let response: Response;
    if (source === "hackernews" && address.searchParams.has("count")) {
      // Reserve time for the default issue if a large section stalls before headers.
      const headers = new AbortController();
      const timer = setTimeout(
        () => headers.abort(new DOMException("Slow issue", "TimeoutError")),
        4000
      );
      try {
        response = await fetchIssue(
          url,
          AbortSignal.any([signal, headers.signal])
        );
      } catch (error) {
        if (
          signal.aborted ||
          !(error instanceof Error && error.name === "TimeoutError")
        ) {
          throw error;
        }
        address.searchParams.delete("count");
        alternate = true;
        response = await fetchIssue(address.href);
      } finally {
        clearTimeout(timer);
      }
    } else {
      response = await fetchIssue(url);
    }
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
      const snapshot = restoredIssue(source, await bounded(store.get(key)));
      if (snapshot) {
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
        const published = restoredIssue(source, await bounded(store.get(key)));
        if (published && published.refresh > previous.refresh) {
          previous = published;
          restore?.(published);
          if (published.refresh > Date.now()) {
            await bounded(store.release(key, owner)).catch(() => null);
            return published;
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
    return restoredIssue(source, winner) ?? previous;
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
              return restoredIssue(source, serialized);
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
  const now = Date.now();
  const available = await Promise.all(
    snapshots.map(async (snapshot, index) => {
      if (snapshot.stories.length && snapshot.checked + day > now) {
        return snapshot;
      }
      // Never change validators, shared leases or retry times using a build snapshot.
      const issue = await releaseIssue(sources[index], now);
      return issue ? { ...snapshot, ...issue } : snapshot;
    })
  );
  return {
    stories: inventory.update(available, extra, now),
    restoring: snapshots.includes(missing),
    delayed: sources.filter((_, index) => snapshots[index].failures > 0),
  };
}
