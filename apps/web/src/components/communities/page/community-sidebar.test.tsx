import { expect, mock, test } from "bun:test";

import type { CommunityData } from "@asm/db";
import { readCommunityFeedSelection } from "@asm/db/communities";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("@/components/layouts/navigation/search-field", () => ({
  default: () => null,
}));
mock.module("@/components/layouts/shell/sidebar-footer-links", () => ({
  default: () => null,
}));
mock.module("./community-about-card", () => ({
  default: () => <section>Community about</section>,
}));
mock.module("./community-people", () => ({
  CommunityPeople: () => <section>People</section>,
}));
mock.module("./community-top-members", () => ({
  CommunityTopMembers: () => null,
}));

const { default: CommunitySidebar, CommunitySidebarCards } =
  await import("./community-sidebar");

function sidebar(type: CommunityData["type"], Cards = CommunitySidebar) {
  const community: CommunityData = {
    _count: { members: 1, posts: 1 },
    accentColor: "slate",
    avatarUrl: null,
    bannerUrl: null,
    createdAt: new Date("2026-10-23T00:00:00Z"),
    description: "Community description",
    id: "community",
    mature: false,
    name: "Community",
    ownerId: "owner",
    rules: ["Stay on topic"],
    slug: "community",
    topics: [],
    type,
    updatedAt: new Date("2026-10-23T00:00:00Z"),
  };
  return renderToStaticMarkup(
    <Cards
      community={community}
      membership={{ role: "OWNER", status: "ACTIVE" }}
      stats={{ communityAura: 0, members: 1, weeklyVisitors: 1 }}
    />
  );
}

test("members see the private community introduction above rules and people", () => {
  const markup = sidebar("PRIVATE");
  expect(markup).toContain("Community about");
  expect(markup).toContain("Stay on topic");
  expect(markup.indexOf("Community about")).toBeLessThan(
    markup.indexOf("Stay on topic")
  );
  expect(markup).toContain("People");
});

for (const type of ["PUBLIC", "RESTRICTED"] as const) {
  test(`${type.toLowerCase()} posts retain their about card`, () => {
    expect(sidebar(type)).toContain("Community about");
  });
}

test("the phone drawer shows the desktop cards inline without a second search field", () => {
  const html = sidebar("PUBLIC", CommunitySidebarCards);
  expect(html).toContain("Community about");
  expect(html).toContain("Stay on topic");
  expect(html).toContain("People");
  expect(html).not.toContain('aria-haspopup="dialog"');
  expect(html).not.toContain("<aside");
});

test("empty community rules do not occupy a card", async () => {
  const { CommunityRules } = await import("./community-rules");
  expect(renderToStaticMarkup(<CommunityRules rules={[]} />)).toBe("");
});

test("the sidebar filter opens a dialog and shows active filters even before opening", async () => {
  const { default: CommunityPostFilters } =
    await import("./community-post-filters");
  const selection = readCommunityFeedSelection(
    new URLSearchParams("type=images&q=mountain")
  );
  const html = renderToStaticMarkup(
    <CommunityPostFilters
      sidebar
      selection={selection}
      searchText={selection.query}
      onSearchTextChange={() => {}}
      onChange={() => {}}
    />
  );
  expect(html).toContain('aria-haspopup="dialog"');
  expect(html).toContain("Filters");
  expect(html).toContain("2 active");
});
