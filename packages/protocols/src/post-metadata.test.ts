import { expect, test } from "bun:test";

import { normalizePost } from "./bluesky/normalize";
import { postViewSchema } from "./bluesky/schemas";
import {
  discoveryContextGap,
  externalNetworkInterestScore,
  externalPostSchema,
} from "./discovery";
import {
  externalAiDeclaration,
  externalPostTopics,
  externalRegionalRelevance,
  externalTopicMatch,
  mergeTopicWeights,
  restoreExternalAiBadges,
} from "./post-metadata";
import { postFixture } from "./testing/fixtures";

const post = () => normalizePost(postViewSchema.parse(postFixture));

test("explicit media opt-in keeps warning labels but never bypasses access restrictions", () => {
  for (const value of ["porn", "sexual", "graphic-media", "nudity"]) {
    const raw = postViewSchema.parse({
      ...postFixture,
      labels: [{ val: value }],
    });
    expect(() => normalizePost(raw)).toThrow();
    expect(normalizePost(raw, 0, true).labels).toContain(value);
    expect(() =>
      normalizePost(
        postViewSchema.parse({
          ...postFixture,
          labels: [{ val: value }, { val: "!no-unauthenticated" }],
        }),
        0,
        true
      )
    ).toThrow();
  }
});

test("metadata survives normalization, snapshots and nested quotes without changing old snapshot requirements", () => {
  const raw = {
    ...postFixture,
    record: {
      ...postFixture.record,
      facets: [
        {
          features: [{ $type: "app.bsky.richtext.facet#tag", tag: "Space" }],
          index: { byteEnd: 10, byteStart: 4 },
        },
        {
          features: [
            {
              $type: "app.bsky.richtext.facet#link",
              uri: "https://nasa.gov/news",
            },
          ],
          index: { byteEnd: 15, byteStart: 11 },
        },
        {
          features: [
            { $type: "app.bsky.richtext.facet#mention", did: "did:plc:alice" },
          ],
          index: { byteEnd: 22, byteStart: 16 },
        },
      ],
      labels: {
        $type: "com.atproto.label.defs#selfLabels",
        values: [{ val: "ai-generated" }],
      },
      langs: ["en-IN"],
      reply: {
        parent: { uri: postFixture.uri },
        root: { uri: postFixture.uri },
      },
      tags: ["Astronomy"],
      text: "✨ #Space link @alice",
    },
  };
  const value = normalizePost(postViewSchema.parse(raw));
  expect(value.facets).toEqual({
    links: ["https://nasa.gov/news"],
    mentions: ["did:plc:alice"],
    tags: ["Space"],
  });
  expect(value.tags).toEqual(["Astronomy"]);
  expect(value.selfLabels).toEqual(["ai-generated"]);
  expect(value.replyRoot).toBe(postFixture.uri);
  expect(externalPostSchema.parse({ ...value, quote: value }).quote).toEqual(
    value
  );
  const {
    tags: _tags,
    facets: _facets,
    selfLabels: _selfLabels,
    replyRoot: _root,
    ...oldSnapshot
  } = value;
  expect(externalPostSchema.safeParse(oldSnapshot).success).toBe(true);
});

test("invalid byte ranges, unsafe URLs and overlapping facets cannot add recommendation metadata", () => {
  const value = normalizePost(
    postViewSchema.parse({
      ...postFixture,
      record: {
        ...postFixture.record,
        facets: [
          {
            features: [
              { $type: "app.bsky.richtext.facet#tag", tag: "invalid" },
            ],
            index: { byteEnd: 3, byteStart: 1 },
          },
          {
            features: [{ $type: "app.bsky.richtext.facet#tag", tag: "Space" }],
            index: { byteEnd: 10, byteStart: 4 },
          },
          {
            features: [
              { $type: "app.bsky.richtext.facet#tag", tag: "overlap" },
            ],
            index: { byteEnd: 10, byteStart: 5 },
          },
          {
            features: [
              { $type: "app.bsky.richtext.facet#tag", tag: "outside" },
            ],
            index: { byteEnd: 60, byteStart: 50 },
          },
        ],
        text: "✨ #Space",
      },
    })
  );
  expect(value.facets?.tags).toEqual(["Space"]);
  const unsafe = normalizePost(
    postViewSchema.parse({
      ...postFixture,
      record: {
        ...postFixture.record,
        facets: [
          {
            features: [
              {
                $type: "app.bsky.richtext.facet#link",
                uri: "http://localhost/private",
              },
            ],
            index: { byteEnd: 5, byteStart: 0 },
          },
        ],
      },
    })
  );
  expect(unsafe.facets?.links).toEqual([]);
});

test("AI declarations survive while warning, access, adult and unknown labels still enforce visibility", () => {
  const value = normalizePost(
    postViewSchema.parse({ ...postFixture, labels: [{ val: "ai-generated" }] })
  );
  expect(externalAiDeclaration(value)).toBe(true);
  for (const label of [
    "porn",
    "sexual",
    "graphic-media",
    "nudity",
    "!warn",
    "!no-unauthenticated",
    "!hide",
    "custom-warning",
  ]) {
    expect(() =>
      normalizePost(
        postViewSchema.parse({
          ...postFixture,
          record: {
            ...postFixture.record,
            labels: {
              $type: "com.atproto.label.defs#selfLabels",
              values: [{ val: label }],
            },
          },
        })
      )
    ).toThrow("not available through public discovery");
    expect(() =>
      normalizePost(
        postViewSchema.parse({
          ...postFixture,
          labels: [{ val: "ai-generated" }, { val: label }],
        })
      )
    ).toThrow();
  }
  const topicOnly = { ...post(), tags: ["ai-generated"], text: "AI artwork" };
  expect(externalAiDeclaration(topicOnly)).toBe(true);
  expect(
    externalAiDeclaration(
      normalizePost(
        postViewSchema.parse({
          ...postFixture,
          labels: [
            { neg: true, val: "ai-generated" },
            { exp: "2000-01-01T00:00:00Z", val: "ai-generated" },
          ],
        })
      )
    )
  ).toBe(false);
});

test("explicit topics outrank alt text, links are domain signals, and short terms do not match unrelated words", () => {
  const value = {
    ...post(),
    facets: {
      links: ["https://www.nasa.gov/news"],
      mentions: [],
      tags: ["Astronomy"],
    },
    media: [
      {
        alt: "Gardening in a greenhouse",
        type: "image" as const,
        url: "https://cdn.bsky.app/image.jpg",
      },
    ],
    tags: ["#Space", "SPACE"],
    text: "Chair design",
  };
  expect(externalPostTopics(value)).toEqual(["space", "astronomy"]);
  expect(externalTopicMatch(value, "space")).toBe(1);
  expect(externalTopicMatch(value, "gardening")).toBe(0.35);
  expect(externalTopicMatch(value, "nasa.gov")).toBe(0.25);
  expect(externalTopicMatch(value, "ai")).toBe(0);
  expect(
    mergeTopicWeights({ "#Space": 2 }, { SPACE: 3 }, { space: 4 })
  ).toEqual({ space: 9 });
});

test("regional relevance uses declared regional languages and content, never a language-to-country guess or author bio", () => {
  expect(
    externalRegionalRelevance({ ...post(), languages: ["en"] }, "en-IN")
  ).toBe(0);
  expect(
    externalRegionalRelevance({ ...post(), languages: ["en-IN"] }, "en-IN")
  ).toBe(1);
  expect(
    externalRegionalRelevance({ ...post(), languages: ["zh-Hant-TW"] }, "zh-TW")
  ).toBe(1);
  expect(
    externalRegionalRelevance({ ...post(), tags: ["India"] }, "en-IN")
  ).toBe(2);
  expect(
    externalRegionalRelevance({ ...post(), text: "News from Brazil" }, "pt-BR")
  ).toBe(2);
  expect(
    externalRegionalRelevance(
      {
        ...post(),
        author: { ...post().author, description: "Lives in India" },
      },
      "en-IN"
    )
  ).toBe(0);
  expect(externalRegionalRelevance(post(), "invalid_locale")).toBe(0);
});

test("explicit AI label variants survive normalization and snapshots without admitting warning labels", () => {
  for (const val of [
    "ai_generated",
    "AI-Generated-Content",
    "aigenerated",
    "ai-generated-media",
  ]) {
    const parsed = postViewSchema.parse({ ...postFixture, labels: [{ val }] });
    const normalized = normalizePost(parsed);
    expect(externalAiDeclaration(externalPostSchema.parse(normalized))).toBe(
      true
    );
    expect(() =>
      normalizePost({ ...parsed, labels: [{ val }, { val: "!warn" }] })
    ).toThrow();
  }
  for (const label of [
    "no-ai-generated",
    "ai",
    "ai-art",
    "ai-generated?",
    "ai-assisted",
    "promotion",
    "bot",
  ]) {
    expect(externalAiDeclaration({ labels: [label] })).toBe(false);
  }
});

test("cached badge repair only touches matching media of the declaring post", () => {
  const url = "https://cdn.bsky.app/source.jpg";
  const external = {
    ...post(),
    selfLabels: ["ai-generated"],
    media: [{ type: "image" as const, alt: "", url }],
  };
  const row = {
    id: external.id,
    external,
    attachments: [{ id: url }, { id: "other" }],
  };
  const repaired = restoreExternalAiBadges(row);
  expect(repaired?.[0]).toMatchObject({
    aiGenerated: true,
    aiGeneratedSource: "bluesky-label",
  });
  expect(repaired?.[1]).toBe(row.attachments[1]);
  expect(row.attachments[0]).not.toHaveProperty("aiGenerated");
  expect(
    restoreExternalAiBadges({ ...row, attachments: repaired })
  ).toBeUndefined();
  expect(restoreExternalAiBadges({ ...row, id: "unrelated" })).toBeUndefined();
  expect(
    restoreExternalAiBadges({
      ...row,
      external: {
        ...external,
        selfLabels: [],
        quote: external,
        author: { ...external.author, labels: ["ai-generated"] },
      },
    })
  ).toBeUndefined();
});

test("generation indicators come from the post itself and match complete hashtags", () => {
  for (const source of ["mastodon", "bluesky"] as const) {
    const base = { source, labels: [] };
    for (const tag of [
      "AIGenerated",
      "#AI_art",
      "AI-Generated-Content",
      "AIvideo",
      "MadeWithAI",
      "ＡＩＧｅｎｅｒａｔｅｄ",
    ]) {
      expect(externalAiDeclaration({ ...base, tags: [tag] })).toBe(true);
      expect(
        externalAiDeclaration({
          ...base,
          facets: { tags: [tag], links: [], mentions: [] },
        })
      ).toBe(true);
    }
    expect(
      externalAiDeclaration({ ...base, text: "Landscape (#AiGenerated)." })
    ).toBe(true);
    expect(externalAiDeclaration({ ...base, aiGenerated: true })).toBe(true);
    for (const text of [
      "AI generated art",
      "A debate about #AI",
      "#NoAIArt",
      "#AIArtists",
      "#AI-generated-free",
      "https://example.com/#AIGenerated",
      "#AIassisted",
    ]) {
      expect(externalAiDeclaration({ ...base, text })).toBe(false);
    }
  }
  const normalized = normalizePost(
    postViewSchema.parse({
      ...postFixture,
      record: { ...postFixture.record, aiGenerated: true },
    })
  );
  expect(externalAiDeclaration(externalPostSchema.parse(normalized))).toBe(
    true
  );
});

test("reaction cards do not supply a discovery interest while genuine headlines and authored captions do", () => {
  const topic = crypto.randomUUID().replaceAll("-", "");
  const title = `${topic} live coverage`;
  const externalLink = {
    title,
    url: "https://assets.example.net/source",
    description: "",
  };
  const news = { ...post(), text: "Breaking news", externalLink };
  expect(externalTopicMatch(news, topic)).toBeGreaterThan(0);
  expect(externalNetworkInterestScore(news, [topic])).toBeGreaterThan(0);
  const invitation = {
    ...news,
    externalLink: {
      ...externalLink,
      title: "Join our server",
      description: `Features, live rooms and ${topic} discussions`,
    },
  };
  expect(externalTopicMatch(invitation, topic)).toBe(0);
  expect(externalNetworkInterestScore(invitation, [topic])).toBe(0);
  for (const signal of [
    { description: `ALT: ${topic}` },
    { url: "https://unrelated.example.net/illustration.gif?size=large" },
  ]) {
    const reaction = { ...news, externalLink: { ...externalLink, ...signal } };
    expect(externalTopicMatch(reaction, topic)).toBe(0);
    expect(externalNetworkInterestScore(reaction, [topic])).toBe(0);
    const authored = { ...reaction, text: `My thoughts on ${topic}` };
    expect(externalTopicMatch(authored, topic)).toBeGreaterThan(0);
    expect(externalNetworkInterestScore(authored, [topic])).toBeGreaterThan(0);
  }
});

test("a long tag list alone or an isolated response is insufficient but a caption and original media are retained", () => {
  const tags = "#spring #sun #clouds #waves #coast #landscape";
  const root = {
    ...post(),
    media: [],
    quote: undefined,
    externalLink: undefined,
    text: tags,
  };
  expect(discoveryContextGap(root)).toBe("tag_list");
  expect(discoveryContextGap({ ...root, text: `wow ${tags} ${tags}` })).toBe(
    "tag_list"
  );
  expect(
    discoveryContextGap({
      ...root,
      text: `How I composed this photograph ${tags} ${tags}`,
    })
  ).toBeUndefined();
  expect(
    discoveryContextGap({ ...root, text: `海の写真 ${tags}` })
  ).toBeUndefined();
  const reply = { ...root, replyTo: post().id, text: "Nice!" };
  expect(discoveryContextGap(reply)).toBe("short_reply");
  expect(
    discoveryContextGap({
      ...reply,
      media: [
        {
          type: "image",
          url: "https://cdn.example.net/pic.jpg",
          alt: "The finished print",
        },
      ],
    })
  ).toBeUndefined();
  expect(discoveryContextGap({ ...root, text: "#春 #空" })).toBeUndefined();
});

test("localized region names work without country lists, city guesses or author biographies", () => {
  for (const locale of ["de-DE", "ja-JP", "it-IT", "es-MX", "fr-FR"]) {
    const location = new Intl.Locale(locale);
    const name = new Intl.DisplayNames([location.language], {
      type: "region",
    }).of(location.region ?? "");
    expect(
      externalRegionalRelevance({ ...post(), text: name ?? "" }, locale)
    ).toBe(2);
  }
  const uncertain = {
    ...post(),
    languages: ["en"],
    text: "Bengaluru and Mumbai",
  };
  expect(externalRegionalRelevance(uncertain, "en-IN")).toBe(0);
});
