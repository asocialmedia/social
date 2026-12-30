import type { GustFollowingAvatar } from "./gust-header";

export type DiscoveryFleetFeed = "personalized" | "trending";

// Both clients expand from the selected tab and collapse before navigating.
export const discoveryMenuMotion = {
  open: { durationMs: 200, ease: [0.22, 1, 0.36, 1] },
  close: { durationMs: 150, ease: [0.4, 0, 0.8, 0.5] },
} as const;

const discoveryOptions = {
  personalized: { label: "For you", value: "personalized" },
  trending: { label: "Trending", value: "trending" },
} as const;

export function discoveryFeedOptions(discovery: DiscoveryFleetFeed) {
  return {
    current: discoveryOptions[discovery],
    alternative:
      discoveryOptions[
        discovery === "personalized" ? "trending" : "personalized"
      ],
  };
}

// Discovery is one visible slot, regardless of which feed its menu selects.
export function homeFeedTabs(discovery: DiscoveryFleetFeed) {
  return [
    discoveryOptions[discovery],
    { label: "Latest", value: "latest" },
    { label: "Following", value: "following" },
  ] as const;
}

export function explorePages(discovery: "for-you" | "trending") {
  const { current } = discoveryFeedOptions(
    discovery === "for-you" ? "personalized" : discovery
  );
  return [
    { label: current.label, value: discovery },
    { label: "Gusts", value: "gusts" },
    { label: "People", value: "people" },
  ] as const;
}

export function discoveryFeedPress<T extends string>(
  active: string,
  selected: T
) {
  return active === selected
    ? ({ type: "open" } as const)
    : ({ feed: selected, type: "navigate" } as const);
}

export function discoveryFleetFeed(
  active: string,
  remembered: DiscoveryFleetFeed
): DiscoveryFleetFeed {
  return active === "personalized" || active === "trending"
    ? active
    : remembered;
}

// Followed authors lead in feed order; remaining followed people fill an empty feed.
export function followingFleetAvatars(
  posts: readonly { userId: string }[],
  people: readonly GustFollowingAvatar[],
  limit = 3
): GustFollowingAvatar[] {
  const byId = new Map(people.map((person) => [person.id, person]));
  const ordered = [...posts.map((post) => byId.get(post.userId)), ...people];
  const seen = new Set<string>();
  const result: GustFollowingAvatar[] = [];
  for (const person of ordered) {
    if (!person || seen.has(person.id)) {
      continue;
    }
    seen.add(person.id);
    result.push(person);
    if (result.length >= limit) {
      break;
    }
  }
  return result;
}
