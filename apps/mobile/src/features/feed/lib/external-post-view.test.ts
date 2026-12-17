import { expect, test } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";

import {
  externalCommentCount,
  externalPostView,
  getExternalPostView,
} from "./external-post-view";
import {
  mediaGridImageUrl,
  mediaImageUrl,
  mediaPosterUrl,
  mediaVideoUrl,
} from "./media-url";

const post: ExternalPost = {
  author: {
    displayName: "Alice",
    handle: "alice.bsky.social",
    id: "did:plc:alice",
    labels: [],
    source: "bluesky",
    upstreamCounts: {},
    url: "https://bsky.app/profile/did:plc:alice",
  },
  createdAt: "2026-10-16T10:00:00.000Z",
  id: "at://did:plc:alice/app.bsky.feed.post/example",
  indexedAt: "2026-10-16T10:00:01.000Z",
  labels: [],
  languages: [],
  media: [],
  revision: "revision",
  segments: [{ text: "Hello" }],
  source: "bluesky",
  text: "Hello",
  upstreamCounts: { likes: 2, quotes: 0, replies: 1, reposts: 0 },
  url: "https://bsky.app/profile/did:plc:alice/post/example",
};

test("external cards retain source identity and combine local comments with upstream replies", () => {
  const source = {
    ...post,
    asm: {
      amplifications: 3,
      amplified: true,
      bookmarked: true,
      comments: 4,
      responses: 5,
    },
  };
  const view = externalPostView(source);
  expect(view.external).toBe(source);
  expect(view.id).toBe(post.id);
  expect(view.user?.id).toBe(post.author.id);
  expect(view._count?.comments).toBe(5);
  expect(externalCommentCount(source, 0)).toBe(1);
  expect(externalCommentCount(source, 6)).toBe(7);
  expect(externalCommentCount(post)).toBe(1);
  expect(view._count?.responses).toBe(5);
  expect(view.viewCount).toBeUndefined();
});

test("quoted parent previews retain Bluesky identity, facets and source media warnings", () => {
  const quote = {
    ...post,
    id: `${post.id}-quoted`,
    labels: ["nudity"],
  };
  const view = externalPostView({ ...post, quote });
  expect(view.external?.quote).toBe(quote);
  const parent = externalPostView(quote);
  expect(parent.user?.id).toBe(quote.author.id);
  expect(parent.external?.segments).toEqual(quote.segments);
  expect(parent.explicitContent).toBe(true);
  expect(view.explicitContent).toBe(false);
  expect(
    externalPostView({
      ...post,
      author: { ...post.author, labels: ["sexual"] },
    }).explicitContent
  ).toBe(true);
  expect(
    externalPostView({ ...post, selfLabels: ["graphic-media"] }).explicitContent
  ).toBe(true);
});

test("the shared gallery receives original remote images and HLS videos with their posters", () => {
  const source = {
    ...post,
    media: [
      {
        alt: "Portrait",
        height: 960,
        type: "image" as const,
        url: "https://cdn.bsky.app/image@jpeg",
        width: 640,
      },
      {
        alt: "A clip",
        thumbnailUrl: "https://video.bsky.app/thumbnail.jpg",
        type: "video" as const,
        url: "https://video.bsky.app/stream/playlist.m3u8",
      },
    ],
  };
  const [image, video] = externalPostView(source).attachments ?? [];
  expect(image && mediaImageUrl("https://asm.example", image)).toBe(
    source.media[0]?.url
  );
  expect(image && mediaGridImageUrl("https://asm.example", image)).toBe(
    source.media[0]?.url
  );

  const sourceWithThumb = {
    ...post,
    media: [
      {
        alt: "Thumbnail test",
        thumbnailUrl: "https://cdn.bsky.app/thumb@jpeg",
        type: "image" as const,
        url: "https://cdn.bsky.app/original@jpeg",
      },
    ],
  };
  const [thumbImage] = externalPostView(sourceWithThumb).attachments ?? [];
  expect(
    thumbImage && mediaGridImageUrl("https://asm.example", thumbImage)
  ).toBe("https://cdn.bsky.app/thumb@jpeg");
  expect(
    video && mediaVideoUrl("https://asm.example", video.id, video.hasHls)
  ).toBe(source.media[1]?.url);
  expect(
    video && mediaPosterUrl("https://asm.example", video.id, video.thumbnailKey)
  ).toBe("https://video.bsky.app/thumbnail.jpg");
});

test("a Bluesky ai-generated label marks media with its declaration source", () => {
  const media = [
    { type: "image" as const, url: "https://cdn.example/a.jpg" },
  ] as ExternalPost["media"];
  const labelled = externalPostView({
    ...post,
    labels: ["ai-generated"],
    media,
  });
  expect(labelled.attachments?.[0]?.aiGenerated).toBe(true);
  expect(labelled.attachments?.[0]?.aiGeneratedSource).toBe("bluesky-label");
  const plain = externalPostView({ ...post, media });
  expect(plain.attachments?.[0]?.aiGenerated).toBeUndefined();
});

test("getExternalPostView reuses the view per post identity", () => {
  const first = getExternalPostView(post);
  expect(getExternalPostView(post)).toBe(first);
  expect(getExternalPostView({ ...post })).not.toBe(first);
});
