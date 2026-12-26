import { expect, test } from "bun:test";

import { explainPost } from "./feed-explanation";

test("feed explanations only describe supported signals for the selected surface", () => {
  const post = { followed: false, social: false, signedIn: true };
  expect(explainPost("latest", post)).toContain("time order");
  expect(explainPost("trending", post)).toContain("Trending");
  expect(explainPost("personalized", post)).not.toContain("You follow");
  expect(
    explainPost("personalized", {
      ...post,
      followed: true,
      community: "travel",
    })
  ).toContain("You follow this author. This post comes from a/travel.");
  expect(
    explainPost("personalized", { ...post, signedIn: false })
  ).not.toContain("past interactions");
});
