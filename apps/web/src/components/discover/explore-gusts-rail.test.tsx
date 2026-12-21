import { expect, test, mock } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

mock.module("@/components/layouts/user/user-avatar", () => ({
  default: () => null,
}));
mock.module("@/components/layouts/user/user-badge", () => ({
  default: () => null,
}));
mock.module("@/components/recommendations/recommendation-tracker", () => ({
  RecommendationTracker: () => null,
}));
const { ExploreGustsRail } = await import("./explore-gusts-rail");
test("Trending Gusts shows portrait placeholders until discovery settles", () => {
  const loading = renderToStaticMarkup(<ExploreGustsRail gusts={[]} loading />);
  expect(loading).toContain('aria-busy="true"');
  expect(loading.match(/animate-pulse/g)).toHaveLength(6);
  expect(renderToStaticMarkup(<ExploreGustsRail gusts={[]} />)).toBe("");
});
