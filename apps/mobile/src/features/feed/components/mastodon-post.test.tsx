import { expect, mock, test } from "bun:test";

import { mastodonPostSchema } from "@asm/protocols/discovery";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("react-native", () => ({
  Pressable: "button",
  Text: "span",
  View: "section",
}));
mock.module("@/theme", () => ({ useAppTheme: () => ({ theme: {} }) }));
mock.module("@/lib/interaction/open-url", () => ({
  openExternalUrl: () => {},
}));
mock.module("../state/use-external-feedback", () => ({
  useExternalFeedback: () => () => {},
}));
const { MastodonPost } = await import("./mastodon-post");
test("Mastodon uses public permalinks, escaped text and local feedback without AT actions", () => {
  const at = new Date().toISOString();
  const text = "A <script> tag";
  const post = mastodonPostSchema.parse({
    source: "mastodon",
    id: "https://mastodon.social/users/example/statuses/42",
    url: "https://mastodon.social/@example/42",
    author: {
      source: "mastodon",
      id: "https://mastodon.social/users/example",
      url: "https://mastodon.social/@example",
      displayName: "Example",
      handle: "example@mastodon.social",
      upstreamCounts: {},
      labels: [],
    },
    revision: at,
    createdAt: at,
    indexedAt: at,
    countersObservedAt: Date.now(),
    media: [],
    labels: [],
    tags: [],
    languages: ["en"],
    text,
    segments: [{ text }],
    upstreamCounts: { likes: 0, replies: 0, quotes: 0, reposts: 0 },
  });
  const html = renderToStaticMarkup(<MastodonPost post={post} />);
  expect(html).toContain("Open on Mastodon");
  expect(html).toContain("Mute author");
  expect(html).toContain("Not interested");
  expect(html).not.toContain("<script>");
  expect(html).not.toContain("/network/bluesky");
  expect(html).toContain(post.author.handle);
});
