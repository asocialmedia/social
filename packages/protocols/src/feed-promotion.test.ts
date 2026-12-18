import { expect, test } from "bun:test";

import { feedPromotionScore, isFeedPromotion } from "./feed-promotion";

test("dealer pitch is excluded without needing OCR or a link", () => {
  expect(
    feedPromotionScore({
      content:
        "Adsil Silicone Dealers in Hyderabad – Muffadal for Quality Sealant Solutions. Why? Typically used for sealing joints.",
    })
  ).toBeLessThan(0);
});

test("ASM, Bluesky, embedded and accessible media promotions", () => {
  for (const post of [
    { content: "ＳＨＯＰ ＮＯＷ" },
    { content: "Use my code HELLO20" },
    { text: "Handmade candles! DM to order" },
    { text: "A great day #spon\u200Bsored" },
    { external: { text: "new gear #ad!" } },
    { text: "Our launch", media: [{ alt: "ORDER IN BULK" }] },
    {
      text: "Launch",
      externalLink: { url: "https://store.example", title: "40% off" },
    },
    { parentPost: { content: "Contact us for a quote" } },
    { external: { quote: { text: "Buy now" } } },
    { text: "New prints for sale https://example.org" },
  ]) {
    expect(isFeedPromotion(post)).toBe(true);
  }
});

test("ordinary discussions, questions and links remain eligible", () => {
  for (const content of [
    "Any trusted silicone dealers in Hyderabad?",
    "This phone cost $600. The camera quality is great.",
    "Stop spamming my feed with ads #advice #adventure",
    "A 30% discount isn't enough to justify it.",
    "We need to talk about affiliate links.",
    "Read my review https://example.org",
    "The local art show was free",
    "",
    null,
  ]) {
    expect(isFeedPromotion({ content })).toBe(false);
  }
});
