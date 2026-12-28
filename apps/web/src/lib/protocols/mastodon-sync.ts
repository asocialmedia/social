import { redis } from "@asm/db";
import { FEED_EVENTS_CHANNEL } from "@asm/protocols/discovery";

export const mastodonSyncKey = (viewer: string) =>
  `asm:protocols:mastodon:sync:${viewer}`;

// Only a version crosses the stream. Reconnect and heartbeat recover missed hints.
export async function notifyMastodonChange(viewer: string) {
  try {
    await redis.eval(
      `
local version=math.max(tonumber(ARGV[1]),tonumber(redis.call('GET',KEYS[1]) or '0')+1)
redis.call('SET',KEYS[1],version,'EX',7776000)
redis.call('PUBLISH',ARGV[2],cjson.encode({viewerId=ARGV[3],source='external-state',revision=version}))
return version`,
      1,
      mastodonSyncKey(viewer),
      Date.now(),
      FEED_EVENTS_CHANNEL,
      viewer
    );
  } catch {
    // A notification failure cannot undo a committed social action.
  }
}
