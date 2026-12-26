import { cacheRedis } from "@asm/db";
import {
  abortable,
  createRedisReadStore,
  waitForReadRetry,
} from "@asm/protocols/discovery";
import type { SharedReadStore } from "@asm/protocols/discovery";

import { parseFeed } from "./parser";
import { sources } from "./stories";
import type { Outlet, WorldStory } from "./stories";

const urls = {
  anime: "https://www.animenewsnetwork.com/news/rss.xml?ann-edition=us",
  eurogamer: "https://www.eurogamer.net/feed",
  variety: "https://variety.com/feed/",
  atlantic: "https://www.theatlantic.com/feed/all/",
  bbc: "https://feeds.bbci.co.uk/news/world/rss.xml",
  nasa: "https://www.nasa.gov/feed/",
  science: "https://www.sciencedaily.com/rss/all.xml",
  lobsters: "https://lobste.rs/rss",
  hackernews: "https://hnrss.org/frontpage",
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
  request: FeedRequest
) {
  let retryAt = 0;
  try {
    const response = await request(urls[source], {
      cache: "no-store",
      redirect: "error",
      headers: previous.headers,
      signal: AbortSignal.timeout(6500),
    });
    const checked = Date.now();
    const maxAge = Number(
      /(?:^|,)\s*max-age=(?<seconds>\d+)/i.exec(
        response.headers.get("cache-control") ?? ""
      )?.groups?.seconds ?? 0
    );
    const interval = Math.max(
      source === "lobsters" ? 7_200_000 : 600_000,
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
    const stories = parseFeed(source, await readXml(response));
    if (!stories.length) {
      throw new Error("No valid stories");
    }
    const headers: Record<string, string> = {};
    const etag = response.headers.get("etag");
    const modified = response.headers.get("last-modified");
    if (etag) {
      headers["If-None-Match"] = etag;
    }
    if (modified) {
      headers["If-Modified-Since"] = modified;
    }
    return { ...next, headers, stories };
  } catch {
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

function bounded<T>(work: Promise<T>) {
  return abortable(work, AbortSignal.timeout(300));
}

// Share snapshots and backoff across web replicas. Keep the local reader usable during Redis outages.
async function sharedRefresh(
  source: Outlet,
  local: Snapshot,
  request: FeedRequest,
  store?: SharedReadStore
) {
  if (!store) {
    return refresh(source, local, request);
  }
  const key = `asm:world:v1:{${source}}`;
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
    return refresh(source, previous, request);
  }
  const next = await refresh(source, previous, request);
  await bounded(
    store.commit(
      key,
      owner,
      JSON.stringify(next),
      Math.max(day, next.refresh - Date.now())
    )
  ).catch(() => false);
  return next;
}

type Schedule = (callback: () => Promise<void>) => void;

export function createReader(request: FeedRequest, store?: SharedReadStore) {
  const cache = new Map<Outlet, Snapshot>();
  const pending = new Map<Outlet, Promise<Snapshot>>();
  return (source: Outlet, schedule?: Schedule) => {
    const previous = cache.get(source) ?? {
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
    const loading = pending.get(source);
    if (loading) {
      return usable ? previous : loading;
    }
    const update = sharedRefresh(source, previous, request, store)
      .then((snapshot) => {
        cache.set(source, snapshot);
        return snapshot;
      })
      .finally(() => pending.delete(source));
    pending.set(source, update);
    if (usable) {
      schedule(async () => {
        await update;
      });
      return previous;
    }
    return update;
  };
}
const read = createReader(fetch, createRedisReadStore(cacheRedis));

export async function worldFeed(schedule?: Schedule) {
  const snapshots = await Promise.all(
    sources.map((source) => read(source, schedule))
  );
  return {
    stories: snapshots.flatMap((snapshot) =>
      Date.now() - snapshot.checked < day ? snapshot.stories : []
    ),
    delayed: sources.filter((_, index) => snapshots[index].failures > 0),
  };
}
