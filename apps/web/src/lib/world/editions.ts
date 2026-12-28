import type { Outlet, WorldStory } from "@asm/ui/lib/world-stories";

// Older apps index theme and image tables by publisher without a fallback.
// Keep the input array stable so the directory order cache can recognize it.
const legacy = new WeakMap<WorldStory[], WorldStory[]>();
export function legacyPublisher(source: Outlet) {
  return source !== "animecorner" && source !== "anitrendz";
}

export function publisherEdition(
  stories: WorldStory[],
  edition: string | null
) {
  if (edition === "2") {
    return stories;
  }
  let compatible = legacy.get(stories);
  if (!compatible) {
    compatible = stories.filter((story) => legacyPublisher(story.source));
    legacy.set(stories, compatible);
  }
  return compatible;
}
