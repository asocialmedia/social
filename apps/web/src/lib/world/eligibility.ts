import { promotionPolicy } from "@asm/db";
import type { WorldStory } from "@asm/ui/lib/world-stories";

import { isWorldPromotion, worldPromotionPost } from "./promotion";

// Apply at the serving boundary, including cached orders. The raw publisher
// inventory remains available to direct links, intentional search and saves.
export async function eligibleWorldStories<T extends WorldStory>(
  stories: T[],
  viewer?: string
) {
  const candidates = stories.filter((story) => !isWorldPromotion(story));
  if (!candidates.length) {
    return [];
  }
  const posts = candidates.map(worldPromotionPost);
  const { suppressed } = await promotionPolicy(posts, viewer);
  return candidates.filter((_, index) => !suppressed.has(posts[index].id));
}
