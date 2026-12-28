import { expect, mock, test } from "bun:test";

import {
  mastodonPostSchema,
  externalDetailPath,
  externalProfilePath,
} from "@asm/protocols/discovery";
import { renderToStaticMarkup } from "react-dom/server";

import { nativeNetworkPath } from "@/features/network/lib/network-paths";

import { getExternalPostView as present } from "../lib/external-post-view";

mock.module("react-native-svg", () => ({
  default: ({ accessibilityLabel }: { accessibilityLabel: string }) => (
    <svg aria-label={accessibilityLabel} />
  ),
  Path: "path",
  Defs: "defs",
  Stop: "stop",
  LinearGradient: "linearGradient",
}));
mock.module("./bluesky-icon", () => ({
  BlueskyIcon: () => <span>Bluesky</span>,
}));
const { ExternalSourceIcon } = await import("./mastodon-icon");
test("the shared card presents a Mastodon address, mark and internal destinations", () => {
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
  const quote = "https://mastodon.online/users/example/statuses/42";
  expect(present({ ...post, quotedUri: quote }).externalParent).toEqual({
    uri: quote,
  });
  const view = present(post);
  expect(view.external?.id).toBe(post.id);
  const html = renderToStaticMarkup(
    <ExternalSourceIcon source={view.external?.source} />
  );
  expect(html).toContain("Mastodon");
  const large = renderToStaticMarkup(
    <ExternalSourceIcon source="mastodon" size={32} />
  );
  expect(large).toContain("Mastodon");
  expect(html).not.toContain("Bluesky");
  expect(externalProfilePath(post.author.id)).toBe(
    `/network/mastodon/profile?actor=${encodeURIComponent(post.author.id)}`
  );
  expect(view.user?.username).toBe(post.author.handle);
  expect(nativeNetworkPath(externalDetailPath(post.id))).toBe(
    `/external-post?uri=${encodeURIComponent(post.id)}`
  );
  expect(nativeNetworkPath(externalProfilePath(post.author.id))).toBe(
    `/external-profile?actor=${encodeURIComponent(post.author.id)}`
  );
  expect(
    nativeNetworkPath("/network/mastodon?uri=https://private/")
  ).toBeNull();
});
