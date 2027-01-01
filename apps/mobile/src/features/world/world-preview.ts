import { worldPhotoLayout } from "@asm/ui/lib/world-feed-client";
import { worldImageUrl } from "@asm/ui/lib/world-stories";
import type { WorldStory } from "@asm/ui/lib/world-stories";

export function worldPreview(story: WorldStory) {
  const layout = worldPhotoLayout(story);
  return {
    image: layout === "none" ? undefined : worldImageUrl(story.key),
    wideImage: layout === "wide",
  };
}
