import { expect, test } from "bun:test";

import { isFeedPromotion, promotionCard } from "./feed-promotion";
import {
  assessPromotion,
  promotionDestination,
  promotionFeatures,
  promotionModel,
} from "./promotion-intent";

const sales = {
  commercial: 0.99,
  solicitation: 0.98,
  creative: 0.99,
  editorial: 0.01,
};
const history = {
  repeated: true,
  commercialDomain: true,
  commercialAccount: true,
  dismissedCampaign: true,
};

test("a model alone, mixed intent and damaged scores cannot remove ordinary posts", () => {
  expect(assessPromotion(promotionFeatures("A painted logo"), sales)).toBe(
    "keep"
  );
  expect(promotionModel({ ...sales, creative: Number.NaN })).toBeNull();
  expect(promotionModel({ ...sales, editorial: undefined })).toBeNull();
  expect(
    assessPromotion(
      promotionFeatures("An apple"),
      { ...sales, creative: 0 },
      history
    )
  ).toBe("keep");
  expect(assessPromotion(promotionFeatures("An apple"), null, history)).toBe(
    "keep"
  );
  expect(
    assessPromotion(
      promotionFeatures("Shop our new range"),
      { ...sales, editorial: 0.7 },
      history
    )
  ).toBe("keep");
  expect(assessPromotion(promotionFeatures("", null, true), sales)).toBe(
    "suppress"
  );
  expect(
    assessPromotion(
      promotionFeatures("My review of this flyer"),
      sales,
      history
    )
  ).toBe("keep");
  expect(
    assessPromotion(
      promotionFeatures("Shop our new range", "https://example.test/shop"),
      null,
      history
    )
  ).toBe("demote");
});

test("attribution keys and host boundaries distinguish affiliate commerce from ordinary links", () => {
  expect(
    promotionDestination("", "https://shop.etsy.com/a?ref=cat_123")
  ).toMatchObject({ affiliate: true, storefront: true });
  expect(
    promotionDestination("", "https://example.test/?aff_id=23")
  ).toMatchObject({ affiliate: true });
  for (const url of [
    "https://news.test/story?utm_source=rss&ref=friend",
    "https://amazon.com.example.test/?tag=tag-20",
    "https://awin1.com@news.test/article",
    "ftp://amazon.com/products/",
    "https://github.com/owner/products",
  ]) {
    expect(promotionDestination("", url)).toMatchObject({
      affiliate: false,
      storefront: false,
    });
  }
});

const ordinary = [
  "Buy now, pay later is a debt trap",
  "My local festival was sponsored by a bakery",
  "I hate the new shop now button",
  "How can we remove buy now from the homepage",
  "An article about the buy now button",
  "I saw this for sale https://example.com/",
  "We found a 30% discount https://example.com/",
  "Where can I buy now?",
  "A concert sponsored by the city",
  "A new paper on the advertising industry",

  "I bought this for $60. Today it is 30% off https://etsy.com/item",
  "Did anyone try this? https://amazon.com/dp/item?tag=some-20",
  "I love this one. The store says shop now for 15% off",
  "We tested the “buy now” button in our app.",
  'Stop saying "shop now" in the comments',
  "Do not buy now, there is a recall",
  "New consumer alert: fake stores say use my code ABCD",
  "The ad says order today and get free shipping",
  "Not an ad! Just my desk setup #ad",
  "My honest review of the coupon code SHOP100",
  "Not sponsored by the company, here are my thoughts",
  "Paid for with my own money. No affiliation",
  "The school fundraiser is on sale now https://school.test",
  "Mutual aid request: DM for details https://aid.test",
  "Our charity auction has free shipping https://charity.test",
  "According to a report the winter sale was 25% off.",
  "New art for my friends, not for sale https://example.test",
  "My hospital offers specialist consultations",
  "Any trusted dealers in Toronto?",
  "An independent news report on the 30% discount https://news.test",
  "No es publicidad. Compra ahora con 30% de descuento",
  "Keine Werbung, jetzt kaufen 30% Rabatt",
  "これは広告ではありません 今すぐ購入 30%割引",
  "विज्ञापन नहीं अभी खरीदें 20% छूट",
  "This open source project is available now https://github.com/example/project",
  "I recommend this camera. https://amazon.com/item?tag=artist-20",
  "https://news.test/?utm_source=social",
  "A town hall this weekend. Admission $10.",
  "The quote of the day: “use my code ABC123”",
  "I painted a poster for the gallery",
  "Should I buy now or wait?",
  "We are looking for volunteers for a community cleanup",
  "New security advisory #123456 https://example.org/alerts",
  "A 40% discount is still overpriced.",
  "Breaking: a business shut down after a phishing scam.",
  "Brilliant set, the photos speak for themselves.",
];
const ads = [
  "Use my code DEAL2026 for free shipping",
  "Shop now at https://store.example.com/products/headphones",
  "Paid partnership with a brand #ad",
  "Get 25% off our winter sale https://store.example.com",
  "Order yours today https://store.example.com",
  "DM to order handmade pottery",
  "Grab yours, free shipping worldwide",
  "Compra ahora 30% de descuento",
  "Compre agora 30% de desconto",
  "Commandez maintenant livraison gratuite",
  "Jetzt kaufen 50% Rabatt",
  "Acquista ora 20% off",
  "अभी खरीदें 20% छूट",
  "今すぐ購入 送料無料",
  "立即购买 限时优惠",
  "지금 구매 30% 할인",
  "اشتر الآن خصم",
  "Exclusive deal https://merchant.test/shop?aff_id=42",
  "Book an appointment today https://maps.app.goo.gl/xyz",
  "New gear #sponsored",
];

test("feed precision regression corpus across native and external envelopes", () => {
  const misses = ads.filter((text) => !isFeedPromotion({ text }));
  const falsePositives = ordinary.filter(
    (content) =>
      isFeedPromotion({ content }) || isFeedPromotion({ text: content })
  );
  const precision =
    (ads.length - misses.length) /
    (ads.length - misses.length + falsePositives.length);
  expect(falsePositives).toEqual([]);
  expect(misses).toEqual([]);
  expect(precision).toBe(1);
});
test("quote posts and reproduced offers retain the author's own context", () => {
  const quote = { text: "Shop now 50% off" };
  expect(isFeedPromotion({ text: "Here is the designer's work", quote })).toBe(
    false
  );
  expect(
    isFeedPromotion({
      content: "My review of a poster",
      attachments: [{ promotionalImage: true }],
    })
  ).toBe(false);
  expect(
    isFeedPromotion({ text: "Archive photo", media: [{ alt: "Buy now" }] })
  ).toBe(false);
  expect(
    isFeedPromotion({
      text: "Look what they are doing",
      externalLink: { title: "50% off", url: "https://example.com" },
    })
  ).toBe(false);
});

test("commercial contact evidence distinguishes service offers from questions and reviews", () => {
  const lead = {
    commercial: 0.94,
    solicitation: 0.91,
    editorial: 0.03,
    creative: 0.08,
  };
  const pitch =
    "Can you scale your team? We help studios ship. Website: https://studio.test Email: team@example.test";
  expect(assessPromotion(promotionFeatures(pitch), lead)).toBe("suppress");
  expect(assessPromotion(promotionFeatures(pitch), null)).toBe("keep");
  expect(
    assessPromotion(
      promotionFeatures(
        "Professional home services. Contact us today! https://studio.test"
      ),
      lead
    )
  ).toBe("suppress");
  expect(
    isFeedPromotion({
      content:
        "Professional home services. Get a free quote today! https://studio.test",
    })
  ).toBe(true);
  for (const text of [
    "Where can I get a free quote for professional services? https://studio.test",
    "I tried these professional services. Get a free quote today! https://studio.test",
    "Contact us today to volunteer https://community.test",
    "Independent review of local services https://example.org",
  ]) {
    expect(isFeedPromotion({ text })).toBe(false);
    expect(assessPromotion(promotionFeatures(text), lead)).toBe("keep");
  }
  const listing = promotionFeatures("New prints in my shop now!");
  expect(assessPromotion(listing, { ...lead, solicitation: 0.76 })).toBe(
    "suppress"
  );
  expect(assessPromotion(listing, null)).toBe("keep");
  expect(
    assessPromotion(promotionFeatures("I'm working in my shop now"), {
      ...lead,
      editorial: 0.8,
    })
  ).toBe("keep");
});

test("service and shipping terms require direct selling context", () => {
  expect(
    isFeedPromotion({ text: "Available for $40 with free shipping!" })
  ).toBe(true);
  expect(
    isFeedPromotion({
      text: "It used to be available for $40 with free shipping.",
    })
  ).toBe(false);
  expect(
    isFeedPromotion({
      text: "Professional cleaning services. Get a quote today. https://studio.test",
    })
  ).toBe(true);
  expect(
    isFeedPromotion({
      text: "A guide to professional services. Get a quote today.",
    })
  ).toBe(false);
  expect(
    isFeedPromotion({ text: "An article about free shipping in my area." })
  ).toBe(false);
});

test("revision evidence pairs a bounded title with its own destination on both networks", () => {
  const link = {
    url: "https://studio.example/services",
    title: "Ｓoftware\u200B   development",
    siteName: "Example company",
  };
  const expected = {
    card: "Software development Example company",
    url: link.url,
  };
  expect(promotionCard({ externalLink: link })).toEqual(expected);
  expect(
    promotionCard({
      embeds: [
        { title: "No URL" },
        { ...link, url: "https://github.com/example/project" },
        { url: "https://news.example/story" },
        link,
      ],
    })
  ).toEqual(expected);
  expect(promotionCard({ embeds: [null, {}, {}, {}, link] })).toBeNull();
  expect(
    promotionCard({ externalLink: { ...link, url: "ftp://studio.example" } })
  ).toBeNull();
  expect(
    promotionCard({ externalLink: { ...link, title: "a".repeat(4096) } })?.card
      .length
  ).toBe(2048);
});

test("service pitches need independent conversion and destination evidence on cold feeds", () => {
  const link = {
    type: "link",
    url: "https://care.example/services",
    title: "Local support provider",
  };
  for (const content of [
    "Access support services with Example. Get personalised disability support to build independence. Contact us today!",
    "Get reliable support services. We provide personalised support to promote independence. Contact us today!",
    "Need better tools? We build custom platforms to help businesses manage their inventory.",
    "We develop bespoke software for clients. Learn more.",
    "We offer cleaning services. Call us to\u200Bday! https://care.example",
  ]) {
    expect(isFeedPromotion({ content, embeds: [link] })).toBe(true);
    expect(
      isFeedPromotion({ external: { text: content, externalLink: link } })
    ).toBe(true);
    expect(isFeedPromotion({ text: content })).toBe(false);
    expect(
      isFeedPromotion({
        content,
        embeds: [
          { ...link, url: "ftp://care.example" },
          { url: link.url, title: "Directory" },
        ],
      })
    ).toBe(false);
  }
});

test("linked explainers, requests, public aid and quoted pitches retain their context", () => {
  const externalLink = {
    url: "https://care.example/services",
    title: "Best specialist and local provider",
  };
  for (const text of [
    "High or low white blood cell count. What does it mean? A complete blood count can help identify whether the level is outside the expected range.",
    "How nutrition supports recovery during cancer treatment. Some patients may experience nausea.",
    "Looking for fresh insights into card games? A guide to tips and strategies.",
    "News report: The new provider campaign says “Contact us today!” and advertises personalised support services.",
    "My doctor explained what a high white blood cell count means. This guide really helped my family.",
    "Where can I get personalised disability support services?",
    "We provide free support services for flood survivors. Contact us today for shelter.",
    "We build custom platforms for businesses in this open source tutorial.",
    "Welcome to the last day of our summit. Here is today's schedule.",
    "We provide personalised support services. Contact us today! That is the pitch I reported as spam.",
    "Their new slogan is “We provide cleaning services. Contact us today!”",
  ]) {
    expect(isFeedPromotion({ text, externalLink })).toBe(false);
    expect(isFeedPromotion({ content: text, embeds: [externalLink] })).toBe(
      false
    );
    expect(
      assessPromotion(promotionFeatures(text, externalLink.url), sales)
    ).toBe("keep");
  }
});
