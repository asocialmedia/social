import { createHash } from "node:crypto";

import { redis } from "@asm/db";
import { abortable, FEED_EVENTS_CHANNEL } from "@asm/protocols/discovery";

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
        next = Date.now() + 10_000;
      })
      .finally(() => {
        pending = false;
      });
  };
}

// The existing stream heartbeat keeps feeds warm while someone is reading.
// One worker runs per minute across replicas. Publisher TTLs and leases still apply.
export const watchWorld = createWorldWatcher(async () => {
  const acquired = await abortable(
    redis.set("asm:world:watch:v1", "1", "EX", 60, "NX"),
    AbortSignal.timeout(750)
  );
  if (!acquired) {
    return;
  }
  const feed = await worldFeed(undefined, true);
  await announceInventory(feed.stories.map((item) => item.key));
  const { warmWorldThumbnails } = await import("./thumbnails");
  await warmWorldThumbnails(feed.stories);
});
