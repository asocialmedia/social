import { createHash } from "node:crypto";

import { redis } from "@asm/db";
import {
  editionSignalsKey,
  editionSignals,
  measureTopicSupply,
} from "@asm/protocols/contracts";
import { abortable, FEED_EVENTS_CHANNEL } from "@asm/protocols/discovery";

import { getWebLogger } from "@/lib/otel";
import {
  publicAnchors,
  replaceAssociations,
} from "@/lib/protocols/recommendations";
import { prioritizeEditionNeighbors } from "@/lib/protocols/semantic-retrieval";
import { updateSemanticIndex } from "@/lib/protocols/semantic-worker";

import { worldFeed } from "./feed";

// Redis serializes the comparison and publication. Only a change to article
// membership produces a hint. Scores and feed order can change independently.
const announce = `
local previous = redis.call('GET', KEYS[1])
if previous == ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[1], 'EX', 86400)
redis.call('PUBLISH', ARGV[2], ARGV[3])
return 1
`;
export async function announceInventory(
  keys: string[],
  inventoryKey = "asm:world:inventory:v1"
) {
  if (!keys.length) {
    return false;
  }
  const revision = createHash("sha256")
    .update(keys.toSorted().join(","))
    .digest("hex");
  return Boolean(
    await abortable(
      redis.eval(
        announce,
        1,
        inventoryKey,
        revision,
        FEED_EVENTS_CHANNEL,
        JSON.stringify({ source: "world" })
      ),
      AbortSignal.timeout(750)
    )
  );
}

export function createWorldWatcher(run: () => Promise<unknown>) {
  let next = 0;
  let pending = false;
  return () => {
    if (pending || Date.now() < next) {
      return;
    }
    pending = true;
    next = Date.now() + 60_000;
    void run()
      .catch(() => {
        getWebLogger()?.warn(
          { event: "world.refresh.failed" },
          "World refresh deferred"
        );
        next = Date.now() + 10_000;
      })
      .finally(() => {
        pending = false;
      });
  };
}

// Each process restores its own public inventory. Per-publisher leases guard
// upstream requests. Only one process announces changes and warms images.
export const watchWorld = createWorldWatcher(async () => {
  const started = Date.now();
  const feed = await worldFeed(undefined, true);
  const supply = measureTopicSupply(
    feed.stories.map((story) => ({
      author: story.source,
      topics: story.tags,
      at: story.published,
      ready: true,
    })),
    Date.now()
  );
  const links = supply.index.links();
  const subjects = editionSignals(feed.stories, Date.now());
  replaceAssociations("world", links);
  replaceAssociations(
    "editorial",
    subjects.map((term) => ({ term, related: [] }))
  );
  void updateSemanticIndex(
    "world",
    feed.stories
      .toSorted((a, b) => b.published - a.published)
      .slice(0, 3072)
      .map((row) => ({
        key: JSON.stringify([row.key, row.title]),
        text: row.title,
        author: row.source,
        tags: row.tags,
      })),
    publicAnchors()
  );
  const acquired = await abortable(
    redis.set("asm:world:watch:v1", "1", "EX", 60, "NX"),
    AbortSignal.timeout(750)
  );
  if (!acquired) {
    return;
  }
  const schedule = prioritizeEditionNeighbors(subjects);
  const depth = Math.ceil(Math.sqrt(subjects.length));
  await redis
    .set(editionSignalsKey, JSON.stringify(schedule), "EX", 180)
    .catch(() => null);
  const changed = await announceInventory(feed.stories.map((item) => item.key));
  getWebLogger()?.info(
    {
      event: "world.inventory",
      subjects: subjects.length,
      promoted_neighbors: schedule
        .slice(0, depth)
        .filter((term) => subjects.indexOf(term) >= depth).length,
      topics: supply.topics,
      links: links.length,
      samples: JSON.stringify(supply.samples),
      publishers: new Set(feed.stories.map((story) => story.source)).size,
      stories: feed.stories.length,
      delayed: feed.delayed,
      changed,
      durationMs: Date.now() - started,
    },
    "World inventory refreshed"
  );
  const { warmWorldThumbnails } = await import("./thumbnails");
  await warmWorldThumbnails(feed.stories);
});

// Stream heartbeats and the timer share the same local in-flight guard.
let refreshTimer: ReturnType<typeof setInterval> | undefined;
export function startWorldRefresh() {
  if (refreshTimer) {
    return;
  }
  watchWorld();
  refreshTimer = setInterval(watchWorld, 60_000);
  refreshTimer.unref();
}
