import { after } from "next/server";

import { worldFeed } from "./feed";
import { articleWindow } from "./ranking";

export function retryWorldInventory() {
  return new Response(null, {
    status: 503,
    headers: { "Cache-Control": "no-store", "Retry-After": "1" },
  });
}

// Keep hits fast even if another publisher is slow. On a miss, join the
// shared restoration once before distinguishing a withdrawal from a cold miss.
export async function lookupWorldStory(key: string) {
  const feed = await worldFeed(after);
  const [story] = articleWindow(feed.stories, [key]);
  if (story || !feed.restoring) {
    return story;
  }
  const restored = await worldFeed(after, "restore");
  const [found] = articleWindow(restored.stories, [key]);
  if (!found && restored.restoring) {
    return retryWorldInventory();
  }
  return found;
}
