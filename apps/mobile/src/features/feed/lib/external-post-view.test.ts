import { expect, test } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";

import { resetViewerCaches } from "@/lib/offline/logout";

import {
  cachedExternalAuthor,
  cachedExternalMedia,
  cachedExternalPost,
  forgetExternalPost,
  rememberExternalPost,
} from "./external-cache";
import {
  externalCommentCount,
  externalPostView,
  getExternalPostView,
} from "./external-post-view";
import { feedPrefetchUrls } from "./feed-prefetch";
import { normalizePostData } from "./feed-types";
import { mediaDownloadDescriptor } from "./media-download";
import {
  mediaGridImageUrl,
  mediaImageUrl,
  mediaPosterUrl,
  mediaVideoSource,
  mediaVideoUrl,
  nextVideoSource,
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

test("external link embeds sanitize tracking params, populate siteName, fall back titles, and detect YouTube links", () => {
  const linkView = externalPostView({
    ...post,
    externalLink: {
      description: "Read more",
      title: "   ",
      url: "http://www.example.com/articles/hello?utm_source=bsky&page=2",
    },
  });
  const [linkEmbed] = JSON.parse(linkView.embeds ?? "[]") as {
    siteName: string | null;
    title: string;
    type: string;
    url: string;
    videoId: string | null;
  }[];
  expect(linkEmbed).toMatchObject({
    siteName: "example.com",
    title: "example.com/articles/hello?utm_source=bsky&page=2",
    type: "link",
    url: "https://www.example.com/articles/hello?page=2",
    videoId: null,
  });

  const ytView = externalPostView({
    ...post,
    externalLink: {
      description: "",
      title: "Demo video",
      url: "https://youtu.be/dQw4w9WgXcQ?si=tracking123&t=42",
    },
  });
  const [ytEmbed] = JSON.parse(ytView.embeds ?? "[]") as {
    siteName: string | null;
    title: string;
    type: string;
    url: string;
    videoId: string | null;
  }[];
  expect(ytEmbed).toMatchObject({
    siteName: "youtu.be",
    title: "Demo video",
    type: "youtube",
    url: "https://youtu.be/dQw4w9WgXcQ?t=42",
    videoId: "dQw4w9WgXcQ",
  });
});

test("mirrors web presentation semanticTags and recommendationSources", () => {
  const sources = [
    {
      action: "like" as const,
      avatarUrl: null,
      displayName: "Bob",
      id: "did:plc:bob",
      username: "bob.bsky.social",
    },
  ];
  const view = externalPostView({
    ...post,
    facets: { links: [], mentions: [], tags: ["Astronomy"] },
    recommendationSources: sources,
    tags: ["astronomy"],
  });
  expect(view.recommendationSources).toEqual(sources);
  expect(view.semanticTags).toEqual(["astronomy"]);
});

test("a saved gallery opens for its viewer until removal or logout", () => {
  const source = {
    ...post,
    media: [
      {
        alt: "Portrait",
        type: "image" as const,
        url: "https://cdn.bsky.app/photo.jpg",
      },
    ],
  };
  rememberExternalPost(post, "me");
  expect(cachedExternalMedia(post.id, "me")).toBeUndefined();
  rememberExternalPost(source, "me");
  expect(cachedExternalMedia(post.id, "me")?.attachments).toHaveLength(1);
  expect(cachedExternalMedia(post.id, "guest")).toBeUndefined();
  forgetExternalPost(post.id, "me");
  expect(cachedExternalMedia(post.id, "me")).toBeUndefined();
  rememberExternalPost(source, "me");
  resetViewerCaches();
  expect(cachedExternalMedia(post.id, "me")).toBeUndefined();
});

test("gallery downloads send only a post identity and attachment index to ASM", () => {
  const source = {
    ...post,
    media: [
      {
        type: "image" as const,
        url: "https://cdn.bsky.app/photo.jpg",
        alt: "Photo",
      },
      {
        type: "video" as const,
        url: "https://video.bsky.app/watch/playlist.m3u8",
        alt: "Video",
      },
    ],
  };
  const item = externalPostView(source).attachments?.[1];
  if (!item) {
    throw new Error("Missing media");
  }
  const result = mediaDownloadDescriptor(
    "https://asocialmedia.cc",
    item,
    source
  );
  expect(result.mimeType).toBe("video/mp4");
  const url = new URL(result.url);
  expect(url.origin).toBe("https://asocialmedia.cc");
  expect(url.searchParams.get("uri")).toBe(post.id);
  expect(url.searchParams.get("index")).toBe("1");
  expect(result.url).not.toContain("video.bsky.app");
});

test("cached Android feed and fullscreen video rows recover the declaration source", () => {
  const external: ExternalPost = {
    ...post,
    selfLabels: ["ai_generated"],
    media: [
      { type: "video", url: "https://video.bsky.app/clip.m3u8", alt: "" },
    ],
  };
  const fresh = externalPostView(external);
  const stale = {
    ...fresh,
    attachments: [
      { id: external.media[0].url, type: "VIDEO", aiGenerated: false },
    ],
  };
  const repaired = normalizePostData(stale);
  expect(repaired.attachments?.[0]).toMatchObject({
    aiGenerated: true,
    aiGeneratedSource: "bluesky-label",
  });
  expect(normalizePostData(repaired)).toBe(repaired);
  expect(stale.attachments[0]?.aiGenerated).toBe(false);
  rememberExternalPost(external, "badge-viewer");
  expect(cachedExternalMedia(external.id, "badge-viewer")?.attachments).toEqual(
    fresh.attachments
  );
  forgetExternalPost(external.id, "badge-viewer");
});

test("a Mastodon card cannot become an offline profile, post or media preview", () => {
  const actor = "https://mastodon.social/users/team";
  const original = {
    ...post,
    id: `${actor}/statuses/42`,
    source: "mastodon" as const,
    author: {
      ...post.author,
      id: actor,
      avatarUrl: "/api/protocols/mastodon/image?kind=avatar&actor=fixture",
      handle: "team@mastodon.social",
      source: "mastodon" as const,
    },
    media: [
      {
        type: "image" as const,
        url: "/api/protocols/mastodon/attachment?uri=fixture",
        alt: "Photo",
      },
    ],
  };
  const view = externalPostView(original);
  expect(feedPrefetchUrls([view], "https://asm.test")).toEqual([]);
  expect(
    feedPrefetchUrls(
      [
        externalPostView({
          ...original,
          media: original.media.map((media) => ({
            ...media,
            type: "video" as const,
          })),
        }),
      ],
      "https://asm.test"
    )
  ).toEqual([]);
  rememberExternalPost(original, "fixture");
  expect(cachedExternalPost(original.id, "fixture")).toBeUndefined();
  expect(cachedExternalMedia(original.id, "fixture")).toBeUndefined();
  expect(cachedExternalAuthor(actor)).toBeUndefined();
});

test("Bluesky clips without a poster or playlist extension stay playable inline", () => {
  const url = "https://video.bsky.app/watch/stream?token=fixture";
  const [video] =
    externalPostView({
      ...post,
      media: [{ alt: "", type: "video", url }],
    }).attachments ?? [];
  expect(video && mediaVideoSource("https://asm.example", video)).toEqual({
    contentType: "hls",
    uri: url,
  });
  expect(mediaVideoSource("https://asm.example", { id: "local" })).toBe(
    "https://asm.example/api/media/local/v/mp4-h264?d=4"
  );
});

test("native clips recover in bounded steps and external sources cannot target an original", () => {
  const base = "https://asm.example";
  const media = { hasHls: true, id: "native", mimeType: "video/mp4" };
  expect(nextVideoSource(media, "primary")).toBe("compatible");
  expect(mediaVideoSource(base, media, "compatible")).toBe(
    "https://asm.example/api/media/native/v/mp4-h264?d=4"
  );
  expect(nextVideoSource(media, "compatible")).toBe("original");
  expect(mediaVideoSource(base, media, "original")).toBe(
    "https://asm.example/api/media/native"
  );
  expect(nextVideoSource(media, "original")).toBeNull();
  expect(nextVideoSource({ ...media, hasHls: false }, "primary")).toBe(
    "original"
  );
  expect(
    nextVideoSource({ ...media, mimeType: "video/quicktime" }, "compatible")
  ).toBeNull();
  for (const id of [
    "https://video.bsky.app/playlist",
    "/api/protocols/mastodon/attachment?uri=one",
  ]) {
    expect(nextVideoSource({ ...media, id }, "primary")).toBeNull();
  }
});

test("Mastodon tags mark every photo and preserve their source after cache repair", () => {
  const view = externalPostView({
    ...post,
    source: "mastodon",
    tags: ["AIArt"],
    media: ["one", "two"].map((url) => ({ alt: "", type: "image", url })),
  });
  expect(view.attachments?.map((item) => item.aiGeneratedSource)).toEqual([
    "mastodon-tag",
    "mastodon-tag",
  ]);
  const stale = {
    ...view,
    attachments:
      view.attachments?.map((item) => ({
        ...item,
        aiGeneratedSource: undefined,
        aiGenerated: false,
      })) ?? [],
  };
  expect(normalizePostData(stale).attachments?.[1]).toMatchObject({
    aiGenerated: true,
    aiGeneratedSource: "mastodon-tag",
  });
});
