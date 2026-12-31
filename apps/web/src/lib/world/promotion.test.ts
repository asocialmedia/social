import { expect, test } from "bun:test";

import { parseFeed } from "./parser";
import { isWorldPromotion, worldPromotionPost } from "./promotion";
import { publicStory } from "./stories";

test.each([
  [
    "Disability services provider",
    "We provide personalised disability support services. Contact us today!",
    true,
  ],
  [
    "Software development company",
    "We build custom software platforms to help businesses process orders.",
    true,
  ],
  [
    "Disability services provider",
    "News report: We investigated the campaign asking readers to contact us today!",
    false,
  ],
  [
    "Disability services provider",
    "We provide free support services to flood survivors. Contact us today for shelter.",
    false,
  ],
  [
    "Software development company",
    "We build custom software for businesses in this open source tutorial.",
    false,
  ],
  [
    "Clinical services provider",
    "What does a high white blood cell count mean?",
    false,
  ],
] as const)(
  "publisher title %s and body %s use shared promotion evidence",
  (title, summary, promotional) => {
    const [story] = parseFeed(
      "bbc",
      `<rss><channel><item>
    <title>${title}</title>
    <description><![CDATA[<p>${summary}</p>]]></description>
    <link>https://studio.example/services</link>
  </item></channel></rss>`
    );
    expect(isWorldPromotion(story)).toBe(promotional);
    expect(publicStory(story).title).toBe(title);
  }
);

test("only the same immutable article reuses its frozen promotion input", () => {
  const [story] = parseFeed(
    "bbc",
    `<rss><channel><item>
      <title>Field report</title>
      <description>Current findings</description>
      <link>https://example.org/report</link>
    </item></channel></rss>`
  );
  const post = worldPromotionPost(story);
  expect(worldPromotionPost(story)).toBe(post);
  expect(Object.isFrozen(post)).toBe(true);
  expect(Object.isFrozen(post.externalLink)).toBe(true);
  const revised = worldPromotionPost({
    ...story,
    summary: "Editorial revision",
  });
  expect(revised).not.toBe(post);
  expect(revised.content).toContain("Editorial revision");
});

test("in-place publisher edits invalidate cached policy inputs and disclosure checks", () => {
  const [story] = parseFeed(
    "bbc",
    `<rss><channel><item>
      <title>Latest regional results</title>
      <description>Research findings</description>
      <link>https://example.org/update</link>
    </item></channel></rss>`
  );
  const initial = worldPromotionPost(story);
  expect(isWorldPromotion(story)).toBe(false);
  story.title = "Sponsored: a new product";
  expect(isWorldPromotion(story)).toBe(true);
  expect(worldPromotionPost(story).externalLink.title).toBe(story.title);
  story.title = initial.externalLink.title;
  story.summary = "Research findings updated";
  expect(isWorldPromotion(story)).toBe(false);
  expect(worldPromotionPost(story).content).toContain(story.summary);
  story.image = "https://example.org/latest.jpg";
  expect(worldPromotionPost(story).externalLink.thumbnailUrl).toBe(story.image);
  story.url = "https://example.org/later";
  expect(worldPromotionPost(story).externalLink.url).toBe(story.url);
  story.tags.push("Sponsored");
  expect(isWorldPromotion(story)).toBe(true);
  story.tags.pop();
  expect(isWorldPromotion(story)).toBe(false);
  expect(initial.externalLink.url).not.toBe(story.url);
});
