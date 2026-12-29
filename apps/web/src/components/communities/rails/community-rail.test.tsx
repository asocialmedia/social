import { expect, test } from "bun:test";

import type { LemmyCommunity } from "@asm/protocols/contracts";
import { lemmyDiscoverySections } from "@asm/protocols/contracts";
import { Flame, Star } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";

import CommunityRail from "./community-rail";

const games: LemmyCommunity = {
  id: "https://example.org/c/games",
  ref: "games",
  title: "Games",
  handle: "!games@example.org",
  activeMonthly: 410,
  subscribers: 1290,
  posts: 243,
  description: "Community discussions",
  category: "gaming",
  nsfw: false,
  icon: null,
  banner: null,
};
const art: LemmyCommunity = {
  ...games,
  id: "https://piefed.social/c/art",
  ref: "art",
  title: "Art",
  handle: "!art@piefed.social",
  category: "art",
  activeMonthly: 37,
  subscribers: 5210,
};

test("Lemmy rails use federated cards in the order of their own upstream metric", () => {
  const { popular, active } = lemmyDiscoverySections([games, art]);
  const popularRail = renderToStaticMarkup(
    <CommunityRail title="Popular on Lemmy" communities={popular} icon={Star} />
  );
  const activeRail = renderToStaticMarkup(
    <CommunityRail
      title="Most active this month on Lemmy"
      communities={active}
      icon={Flame}
    />
  );
  for (const html of [popularRail, activeRail]) {
    expect(html).toContain("snap-x");
    expect(html).toContain("data-sidebar-scroll-x");
    expect(html).toContain('href="/communities/lemmy?community=games"');
    expect(html).toContain('href="/communities/lemmy?community=art"');
    expect(html).toContain("subscribers");
    expect(html).toContain("active/month");
    expect(html).not.toMatch(/\b(?:aura|members|join)\b/iu);
    expect(html).toContain(art.handle);
    expect(html).toContain(games.handle);
  }
  expect(popularRail.indexOf(art.handle)).toBeLessThan(
    popularRail.indexOf(games.handle)
  );
  expect(activeRail.indexOf(games.handle)).toBeLessThan(
    activeRail.indexOf(art.handle)
  );
});

test("an empty Lemmy section renders no track or heading", () => {
  const { active } = lemmyDiscoverySections([{ ...games, activeMonthly: 0 }]);
  expect(
    renderToStaticMarkup(
      <CommunityRail
        title="Most active this month on Lemmy"
        communities={active}
        icon={Flame}
      />
    )
  ).toBe("");
});
