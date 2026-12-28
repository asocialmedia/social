import { redis } from "@asm/db";
import {
  mastodonInstance,
  mastodonInventoryFor,
  mastodonActorForPost,
} from "@asm/protocols/discovery";

// A withdrawal can race classification or a cache read. Recheck the coordinator
// fences immediately before emitting bytes, including a range from a cached clip.
export async function mastodonMediaCurrent(
  actor: string,
  post?: { id: string; revision: string }
) {
  try {
    const key = mastodonInventoryFor(
      mastodonInstance.parse(new URL(actor).hostname)
    );
    const restriction = `${key}:restricted:${actor}`;
    if (!post) {
      return (await redis.exists(restriction)) === 0;
    }
    if (mastodonActorForPost(post.id) !== actor) {
      return false;
    }
    const id = post.id.split("/").at(-1);
    const [restricted, withdrawn, version] = await redis.mget(
      restriction,
      `${key}:withdrawn:${id}`,
      `${key}:revision:${id}`
    );
    return (
      !restricted && !withdrawn && version === String(Date.parse(post.revision))
    );
  } catch {
    return false;
  }
}
