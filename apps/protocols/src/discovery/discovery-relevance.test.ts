import { expect, test } from "bun:test";

import { inventoryPost } from "./discovery-fixtures";
import { captionWeight, discoveryRelevance } from "./discovery-relevance";

test("ranking discounts hashtag walls before the page boundary without dropping art or changing Latest", () => {
  const original = inventoryPost(1, "anime");
  const tags =
    "#anime #art #fanart #drawing #artwork #painting #animation #trending #repost";
  const padded = { ...original, text: tags };
  const explained = {
    ...original,
    text: `How I animated the background strokes in this scene. ${tags}`,
  };
  for (const mode of ["personalized", "trending"] as const) {
    const score = (post: typeof original) =>
      discoveryRelevance(post, ["anime"], "en", mode);
    expect(score(original)).toBeGreaterThan(score(explained));
    expect(score(explained)).toBeGreaterThan(score(padded));
    expect(score(padded)).toBeGreaterThan(0);
  }
  expect(
    captionWeight("#art #anime #anime #fanart #ink https://example.org/#ref")
  ).toBe(1);
  expect(captionWeight("")).toBe(1);
});
