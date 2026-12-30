import type { WorldSort } from "./world-filters";
import { sources } from "./world-stories";
import type {
  OutletPrefs,
  Outlet,
  WorldCategory,
  WorldStory,
} from "./world-stories";

export function worldUpdatePreview(
  stories: readonly Pick<WorldStory, "source">[]
) {
  const count = stories.length;
  if (!count) {
    return null;
  }
  const publishers = new Set<Outlet>();
  for (const { source } of stories) {
    publishers.add(source);
    if (publishers.size === 3) {
      break;
    }
  }
  return {
    label: count === 1 ? "1 new story" : `${count} new stories`,
    publishers: [...publishers],
  };
}

// Use the exact same request and key for warm reads, pagination and live checks.
// The server treats pins and mutes as sets and searches without case sensitivity.
export function worldBrowseParams(
  prefs: OutletPrefs,
  {
    category = "All",
    source = "all",
    sort = "Mixed",
    query = "",
  }: {
    category?: WorldCategory;
    source?: Outlet | "all";
    sort?: WorldSort;
    query?: string;
  } = {}
) {
  const muted = sources.filter((item) => prefs.muted.includes(item));
  const pinned = sources.filter(
    (item) => prefs.pinned.includes(item) && !muted.includes(item)
  );
  return new URLSearchParams({
    edition: "2",
    category,
    source,
    sort,
    q: query.trim().replaceAll(/\s+/gu, " ").toLowerCase(),
    ...(pinned.length ? { pinned: pinned.join(",") } : {}),
    ...(muted.length ? { muted: muted.join(",") } : {}),
  }).toString();
}

// Keep text-only stories compact. A discovery request gets a small fixed
// thumbnail beside the title, never a new full-height panel above the reader.
export function worldPhotoLayout(story: WorldStory, cachedImage = false) {
  if (story.imageStatus === "missing") {
    return "none";
  }
  if (story.imageStatus === "ready" || story.image || cachedImage) {
    return "wide";
  }
  return story.imageStatus === "unknown" ? "compact" : "none";
}

export { checkWorldCursor } from "./world-stories";
