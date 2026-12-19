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

test("local business pitches use directions as a call to action", () => {
  const location = "https://maps.app.goo.gl/example";
  expect(
    isFeedPromotion({
      content: `Choosing the Right Industrial Tape Supplier. Compare their product range. ${location}`,
    })
  ).toBe(true);
  expect(
    isFeedPromotion({
      text: "Industrial applications of glue",
      externalLink: { url: location },
    })
  ).toBe(true);
  expect(
    isFeedPromotion({ text: "Our game is 25% off for the winter sale!" })
  ).toBe(true);
  expect(
    isFeedPromotion({ content: `Coffee with friends here ${location}` })
  ).toBe(false);
  expect(
    isFeedPromotion({ text: `Is this supplier any good? ${location}` })
  ).toBe(false);
});

test("service pitches require a conversion destination", () => {
  expect(
    isFeedPromotion({
      content: "Visit now :- https://example.com/collections/gifts",
    })
  ).toBe(true);
  expect(
    isFeedPromotion({
      content:
        "Our practice offers specialist consultations https://maps.app.goo.gl/example",
    })
  ).toBe(true);
  expect(
    isFeedPromotion({ content: "My hospital offers specialist consultations" })
  ).toBe(false);
});

test("image promotions require sales intent and independent evidence", () => {
  for (const ocrText of [
    "Shop now\n50% OFF",
    "BOOK YOUR SLOT\nCall: 98765 43210",
    "20% off at store.example.com",
  ]) {
    expect(isFeedPromotion({ postMedias: [{ ocrText }] })).toBe(true);
  }
  for (const ocrText of [
    "Scam alert! Shop now 50% off",
    "Admission $12",
    "Order now",
    "Book review",
    "Contact 123456789",
  ]) {
    expect(isFeedPromotion({ postMedias: [{ ocrText }] })).toBe(false);
  }
  expect(
    isFeedPromotion({
      parentPost: { attachments: [{ promotionalImage: true }] },
    })
  ).toBe(true);
});

test("clinical terminology does not exempt a provider listing from the location and offer signals", () => {
  const location = "https://maps.app.goo.gl/example";
  const pitch = "Dr. Example offers specialist hematology consultation.";
  const copy = "Testing helps decide whether further investigation is needed.";
  expect(isFeedPromotion({ content: [copy, pitch, location].join(" ") })).toBe(
    true
  );
  expect(isFeedPromotion({ text: [copy, pitch].join(" ") })).toBe(false);
  expect(isFeedPromotion({ text: [copy, location].join(" ") })).toBe(false);
  for (const lead of [
    "I recommend this clinic.",
    "News report about an investigation.",
    "My honest review:",
  ]) {
    expect(
      isFeedPromotion({ text: [lead, copy, pitch, location].join(" ") })
    ).toBe(false);
  }
});
