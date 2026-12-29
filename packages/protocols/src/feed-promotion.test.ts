import { expect, test } from "bun:test";

import { feedPromotionScore, isFeedPromotion } from "./feed-promotion";

test("priced product cards require multiple distinct labelled links in the sales copy", () => {
  const links =
    "Catalogue: https://example.org/1\nDetails: https://example.org/2";
  const offer = "Hand-painted accessories, ¥4500";
  expect(isFeedPromotion({ text: `${offer}\n${links}` })).toBe(true);
  expect(
    isFeedPromotion({ text: `I paid $13.00 for this and tested it.\n${links}` })
  ).toBe(false);
  expect(
    isFeedPromotion({ text: `Paper presentation and materials\n${links}` })
  ).toBe(false);
  expect(
    isFeedPromotion({ text: `${offer}\n${links.replace("/2", "/1")}` })
  ).toBe(false);
  expect(isFeedPromotion({ text: offer, media: [{ alt: links }] })).toBe(false);
});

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

test("embeds and third-person SEO directory listings are detected without named hacks", () => {
  const shortUrl = "https://short.example/abc123";
  const mapsResolved = {
    description: "Find local businesses, view maps and get driving directions.",
    siteName: "Google Maps",
    title: "Google Maps",
    type: "link",
    url: "https://www.google.com/maps/place/example",
  };
  const seoClinicBody = [
    "Specialist Care Guide — Understanding Timely Consultations",
    "Modern outpatient care focuses on structured screening, accurate diagnosis, and tailored treatment plans for patients seeking specialist support.",
    "Knowing when you should consult a specialist clinic helps ensure proper evaluation, clear management options, and consistent follow-up care over time.",
    "Experienced doctors coordinate diagnostic testing and guide patients through each stage of evaluation, from initial assessment to long-term monitoring.",
    shortUrl,
  ].join("\n");
  expect(
    isFeedPromotion({ content: seoClinicBody, embeds: [mapsResolved] })
  ).toBe(true);
  expect(
    isFeedPromotion({
      content: seoClinicBody,
      embeds: [
        {
          description:
            "Specialist hematology clinic providing expert diagnosis and comprehensive patient care.",
          siteName: "Example Directory",
          title: "Regional Specialty Clinic",
          type: "link",
          url: shortUrl,
        },
      ],
    })
  ).toBe(true);
  const industrialOfferWithTailoring = [
    "Industrial Solutions — Selecting Reliable Equipment",
    "Choosing durable wholesale components tailored according to project specifications delivers consistent performance across demanding industrial applications.",
    "Browse the full product range for bulk orders and long-lasting quality.",
    shortUrl,
  ].join("\n");
  expect(
    isFeedPromotion({
      content: industrialOfferWithTailoring,
      embeds: [mapsResolved],
    })
  ).toBe(true);
});

test("legitimate first-person, short referral, reporting and explainer posts remain eligible", () => {
  const mapsUrl = "https://maps.app.goo.gl/example";
  const longBenignBody =
    "Outpatient care focuses on structured screening, accurate diagnosis, and tailored treatment plans for patients seeking specialist support over time. Doctors coordinate diagnostic testing and guide patients through each stage of evaluation, from initial assessment to long-term monitoring and recovery planning across primary and secondary clinics.";
  for (const post of [
    {
      content: `I visited this clinic today and the consultation was thorough.\n${mapsUrl}`,
    },
    {
      content: `My family recommends this specialist center for anyone looking nearby.\n${mapsUrl}`,
    },
    {
      content: `Dr. Example evaluates injuries and offers consultations.\n${mapsUrl}`,
    },
    {
      content: `News report: ${longBenignBody}\n${mapsUrl}`,
    },
    {
      content: `According to a report, wait times improved across local clinics this quarter.\n${mapsUrl}`,
    },
    {
      content: `${longBenignBody}\nIs this clinic accepting referrals? ${mapsUrl}`,
    },
    {
      content: `We had coffee next door to the hospital today.\n${mapsUrl}`,
    },
    {
      content: longBenignBody,
    },
    {
      content: `${longBenignBody}\nhttps://example.org/health-overview`,
      embeds: [
        {
          description: "A public health overview of outpatient wait times.",
          siteName: "Public Health Journal",
          title: "Outpatient Care Trends",
          type: "link",
          url: "https://example.org/health-overview",
        },
      ],
    },
  ]) {
    expect(isFeedPromotion(post)).toBe(false);
  }
});

test("OCR poster actions require independent contact, offer, or price signals", () => {
  for (const ocrText of [
    "Get a free quote\nCall 98765 43210",
    "Book a consultation\nhttps://clinic.example.com",
    "Scan the QR\n20% OFF",
  ]) {
    expect(isFeedPromotion({ postMedias: [{ ocrText }] })).toBe(true);
  }
  for (const ocrText of [
    "Get a free quote",
    "Scan the QR to view the museum map",
    "Warning: scam poster says get a free quote call 98765 43210",
  ]) {
    expect(isFeedPromotion({ postMedias: [{ ocrText }] })).toBe(false);
  }
});

test("location previews cannot turn personal experiences or public notices into advertisements", () => {
  const url = "https://maps.app.goo.gl/example";
  const notice =
    "The center will be closed for maintenance. Patients seeking care can use the entrance across the road. ";
  for (const body of [
    "My doctor offers comprehensive care and helped me last week.",
    notice.repeat(5),
    "How do patients book an appointment?",
  ]) {
    expect(
      isFeedPromotion({
        content: `${body}\n${url}`,
        embeds: [{ siteName: "Google Maps", url, title: "Clinic" }],
      })
    ).toBe(false);
  }
});

test("priced stock announcements with a sales link are promotions", () => {
  const text =
    "🛒 In Stock Now — Japan Import!\n✨ One Piece - Usopp - S.H.Figuarts - Romance Dawn - 2027 Re-release (Bandai Spirits)\n📦 $74.21\n#AnimeFigure #Toyphotography";
  const externalLink = {
    url: "https://solarisjapan.com/products/usopp",
    title: "One Piece - Usopp - S.H.Figuarts",
  };
  expect(
    isFeedPromotion({
      text: `${text} Details`,
      segments: [{ text }, { text: " Details", href: externalLink.url }],
    })
  ).toBe(true);
  expect(isFeedPromotion({ text, externalLink })).toBe(true);
  expect(isFeedPromotion({ external: { text, externalLink } })).toBe(true);
  expect(
    isFeedPromotion({
      content: "Pre-orders now open! Signed prints USD 24",
      embeds: [externalLink],
    })
  ).toBe(true);
  expect(
    isFeedPromotion({
      content:
        "Back in stock! Collector print £24 https://example.org/shop/print",
    })
  ).toBe(true);
  expect(
    isFeedPromotion({
      text: "Now in stock — limited print €35",
      externalLink: { url: "https://example.org/print" },
    })
  ).toBe(true);
});

test("stock, prices and store previews alone do not suppress collectors", () => {
  const externalLink = {
    url: "https://example.org/products/figure",
    title: "In Stock Now — Japan Import $74.21",
  };
  for (const text of [
    "I bought this figure for $74.21 and took these photos.",
    "In stock now for $74.21. Is the paint any better?",
    "Back in stock! My review of the $74.21 reissue.",
    "Finally in stock now. Look at the new sculpt!",
    "In stock now — Japan Import",
    "In stock now — see the gallery",
    "Back in stock! https://example.org/products/$74.21",
    "The ad says “In stock now — $74.21”",
    "“In stock now — $74.21”. Those are the words on the ad. The paint still looks awful.",
    '🛒 "In stock now — $74.21" is what they promised.',
  ]) {
    expect(isFeedPromotion({ text, externalLink })).toBe(false);
  }
  expect(isFeedPromotion({ text: "In stock now for $74.21" })).toBe(false);
});

test("hashtag navigation alone does not make a stock alert a listing", () => {
  const text = "In stock now for $74.21";
  for (const tag of ["figures", "shop", "products"]) {
    const url = `https://mastodon.social/tags/${tag}`;
    expect(isFeedPromotion({ text: `${text} ${url}` })).toBe(false);
    expect(isFeedPromotion({ text, externalLink: { url } })).toBe(false);
  }
});
