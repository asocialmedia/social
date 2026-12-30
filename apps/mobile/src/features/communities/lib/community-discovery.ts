import { lemmyDiscoverySections } from "@asm/protocols/contracts";
import type { LemmyCommunity } from "@asm/protocols/contracts";

import type { CommunityData, CommunityPage } from "./communities-api";

export const COMMUNITY_PAGE_GUTTER = 16;
export const COMMUNITY_SEARCH_ROW_INDEX = 1;
export const COMMUNITY_SOURCES = [
  { label: "All", value: "all", description: "ASM and federated communities" },
  { label: "ASM", value: "asm", description: "Communities on asocialmedia" },
  {
    label: "Lemmy",
    value: "lemmy",
    description: "Public communities across the fediverse",
  },
] as const;
export type CommunitySource = (typeof COMMUNITY_SOURCES)[number]["value"];
export type CommunityDiscoveryRow =
  | { key: string; kind: "lemmy"; community: LemmyCommunity }
  | {
      key: "lemmy-popular" | "lemmy-active";
      kind: "lemmy-rail";
      communities: LemmyCommunity[];
      icon: "users" | "zap";
      title: string;
    }
  | { key: "hero"; kind: "hero" }
  | { key: "search"; kind: "search" }
  | { key: "browse"; kind: "browse" }
  | { key: "state"; kind: "state" }
  | {
      key: "joined" | "trending" | "growing";
      kind: "rail";
      communities: CommunityData[];
      icon: "users" | "flame" | "zap";
      title: string;
      // Slugs with unread community-chat activity (joined rail only).
      unreadSlugs?: ReadonlySet<string>;
    }
  | { key: string; kind: "community"; community: CommunityData };

export function communityDiscoveryRows({
  page,
  communities,
  showRails,
  source = "all",
  federated = [],
}: {
  source?: CommunitySource;
  federated?: LemmyCommunity[];
  page: CommunityPage | null;
  communities: CommunityData[];
  showRails: boolean;
}): CommunityDiscoveryRow[] {
  const rows: CommunityDiscoveryRow[] = [
    { key: "hero", kind: "hero" },
    { key: "search", kind: "search" },
  ];
  if (showRails && page && source !== "lemmy") {
    const rails = [
      {
        communities: page.joined,
        icon: "users",
        key: "joined",
        title: "Joined on ASM",
      },
      {
        communities: page.sections.trending,
        icon: "flame",
        key: "trending",
        title: "Trending on ASM",
      },
      {
        communities: page.sections.growing,
        icon: "zap",
        key: "growing",
        title: "Growing on ASM",
      },
    ] as const;
    for (const rail of rails) {
      if (rail.communities.length) {
        rows.push({ ...rail, kind: "rail" });
      }
    }
  }
  if (showRails && source !== "asm" && federated.length) {
    const { popular, active } = lemmyDiscoverySections(federated);
    if (popular.length) {
      rows.push({
        kind: "lemmy-rail",
        key: "lemmy-popular",
        title: "Popular on Lemmy",
        icon: "users",
        communities: popular,
      });
    }
    if (active.length) {
      rows.push({
        kind: "lemmy-rail",
        key: "lemmy-active",
        title: "Most active this month on Lemmy",
        icon: "zap",
        communities: active,
      });
    }
  }
  rows.push({ key: "browse", kind: "browse" });
  const native = source === "lemmy" ? [] : communities;
  // Leave room for the next native page so it appends below the current rows.
  const remoteLimit =
    native.length && page?.nextCursor ? native.length : federated.length;
  const external = source === "asm" ? [] : federated.slice(0, remoteLimit);
  for (
    let index = 0;
    index < Math.max(native.length, external.length);
    index += 1
  ) {
    if (native[index]) {
      rows.push({
        community: native[index],
        key: `community:${native[index].id}`,
        kind: "community",
      });
    }
    if (external[index]) {
      rows.push({
        community: external[index],
        key: `lemmy:${external[index].id}`,
        kind: "lemmy",
      });
    }
  }
  if (!(native.length || external.length)) {
    rows.push({ key: "state", kind: "state" });
  }
  return rows;
}

// Marks the joined rail with the slugs that have unread community-chat
// activity, driving the accent unread dot on those rail cards. Only the
// joined rail carries marks; discovery rails never do.
export function withUnreadChatSlugs(
  rows: CommunityDiscoveryRow[],
  unreadSlugs: ReadonlySet<string>
): CommunityDiscoveryRow[] {
  return rows.map((row) =>
    row.kind === "rail" && row.key === "joined" ? { ...row, unreadSlugs } : row
  );
}
