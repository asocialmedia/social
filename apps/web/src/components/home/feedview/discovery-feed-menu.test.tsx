import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { DiscoveryFeedMenu } from "./discovery-feed-menu";

test("Explore and Home expose the selected feed as one menu trigger", () => {
  for (const surface of ["Explore", "Fleets"] as const) {
    const html = renderToStaticMarkup(
      <DiscoveryFeedMenu
        active="personalized"
        discovery="personalized"
        onChange={() => {}}
        surface={surface}
      />
    );
    expect(html).toContain(`aria-label="For you, choose ${surface} feed"`);
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-current="page"');
    expect(html).not.toContain("Trending");
  }
});

test("Gusts keeps the selected Explore feed visible but inactive", () => {
  const html = renderToStaticMarkup(
    <DiscoveryFeedMenu
      active="gusts"
      discovery="trending"
      onChange={() => {}}
      surface="Explore"
    />
  );
  expect(html).toContain('aria-label="Trending, choose Explore feed"');
  expect(html).not.toContain("aria-current");
  expect(html).not.toContain("For you");
});
