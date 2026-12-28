import { expect, test } from "bun:test";

import type { CommunityData, CommunityPage } from "./communities-api";
import {
  COMMUNITY_SEARCH_ROW_INDEX,
  communityDiscoveryRows,
  withUnreadChatSlugs,
} from "./community-discovery";

const community: CommunityData = {
  _count: { members: 3, posts: 1 },
  accentColor: "ember",
  avatarUrl: null,
  bannerUrl: null,
  createdAt: "2026-09-22",
  description: "A space",
  id: "community",
  mature: false,
  name: "Community",
  ownerId: "owner",
  slug: "community",
  topics: ["art"],
  type: "PUBLIC",
  updatedAt: "2026-09-22",
};
const page: CommunityPage = {
  auras: {},
  communities: [community],
  counts: { all: 1 },
  joined: [community],
  nextCursor: null,
  sections: { growing: [community], trending: [] },
  stats: { communities: 1, members: 3, posts: 1 },
  total: 1,
};

test("the sticky row is search and the first All result remains a normal card", () => {
  const rows = communityDiscoveryRows({
    communities: page.communities,
    page,
    showRails: true,
  });
  expect(rows[COMMUNITY_SEARCH_ROW_INDEX]?.kind).toBe("search");
  expect(rows.map((row) => row.key)).toEqual([
    "hero",
    "search",
    "joined",
    "growing",
    "browse",
    "community:community",
  ]);
  expect(rows.at(-1)).toMatchObject({ community, kind: "community" });
});
test("filtering and empty results retain search without rendering discovery rails", () => {
  const rows = communityDiscoveryRows({
    communities: [],
    page,
    showRails: false,
  });
  expect(rows.map((row) => row.key)).toEqual([
    "hero",
    "search",
    "browse",
    "state",
  ]);
  expect(rows[COMMUNITY_SEARCH_ROW_INDEX]?.kind).toBe("search");
});
test("only the joined rail carries unread chat marks", () => {
  const rows = withUnreadChatSlugs(
    communityDiscoveryRows({
      communities: page.communities,
      page,
      showRails: true,
    }),
    new Set(["community"])
  );
  const joined = rows.find((row) => row.key === "joined");
  const growing = rows.find((row) => row.key === "growing");
  expect(joined).toMatchObject({
    kind: "rail",
    unreadSlugs: new Set(["community"]),
  });
  expect(growing).toMatchObject({ kind: "rail" });
  expect("unreadSlugs" in (growing ?? {})).toBe(false);
});

test("mixed results keep the ASM rails and Aura map separate from canonical Lemmy cards", () => {
  const external = {
    id: "https://example.org/c/community",
    ref: "opaque-ref",
    title: "Community",
    handle: "!community@example.org",
    description: "Featured",
    category: "art",
    banner: null,
    icon: null,
    subscribers: 123,
    posts: 5,
    activeMonthly: 12,
    nsfw: false,
  };
  const inputs = {
    communities: [community],
    federated: [external],
    page,
    showRails: true,
  };
  expect(
    communityDiscoveryRows({ ...inputs, source: "all" }).map((row) => row.key)
  ).toEqual([
    "hero",
    "search",
    "joined",
    "growing",
    "lemmy-popular",
    "lemmy-active",
    "browse",
    "community:community",
    `lemmy:${external.id}`,
  ]);
  expect(
    communityDiscoveryRows({ ...inputs, source: "lemmy" }).map((row) => row.key)
  ).toEqual([
    "hero",
    "search",
    "lemmy-popular",
    "lemmy-active",
    "browse",
    `lemmy:${external.id}`,
  ]);
  expect(
    communityDiscoveryRows({ ...inputs, source: "asm" }).some(
      (row) => row.kind === "lemmy"
    )
  ).toBe(false);
  expect(
    communityDiscoveryRows({ ...inputs, source: "all", federated: [] }).at(-1)
      ?.kind
  ).toBe("community");
  expect(
    communityDiscoveryRows({
      ...inputs,
      source: "all",
      communities: [],
      page: null,
    }).at(-1)?.kind
  ).toBe("lemmy");
  const mixed = {
    ...inputs,
    federated: [
      external,
      { ...external, id: "https://example.org/c/art" },
      { ...external, id: "https://example.org/c/music" },
    ],
  };
  const activeCommunity = {
    ...external,
    id: "https://example.org/c/active",
    subscribers: 1,
    activeMonthly: 999,
  };
  const lemmyRows = communityDiscoveryRows({
    ...inputs,
    source: "lemmy",
    federated: [external, activeCommunity],
  });
  expect(lemmyRows.find((row) => row.key === "lemmy-popular")).toMatchObject({
    title: "Popular on Lemmy",
    communities: [external, activeCommunity],
  });
  expect(lemmyRows.find((row) => row.key === "lemmy-active")).toMatchObject({
    title: "Most active this month on Lemmy",
    communities: [activeCommunity, external],
  });
  expect(lemmyRows.filter((row) => row.kind === "lemmy")).toHaveLength(2);
  for (const rows of [
    communityDiscoveryRows({ ...inputs, source: "asm" }),
    communityDiscoveryRows({ ...inputs, showRails: false }),
  ]) {
    expect(rows.some((row) => row.kind === "lemmy-rail")).toBe(false);
  }
  const firstPage = communityDiscoveryRows({
    ...mixed,
    page: { ...page, nextCursor: "next" },
  });
  const allPages = communityDiscoveryRows({
    ...mixed,
    communities: [community, { ...community, id: "more" }],
  });
  expect(firstPage.map((row) => row.kind).slice(-2)).toEqual([
    "community",
    "lemmy",
  ]);
  expect(allPages.slice(0, firstPage.length)).toEqual(firstPage);
  expect(allPages.slice(firstPage.length).map((row) => row.kind)).toEqual([
    "community",
    "lemmy",
    "lemmy",
  ]);
  expect(page.auras).toEqual({});
  expect(page.joined).toEqual([community]);
});
