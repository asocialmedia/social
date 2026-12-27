import { expect, test } from "bun:test";

import { parseFeed } from "./parser";
import { isWorldPromotion } from "./promotion";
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
