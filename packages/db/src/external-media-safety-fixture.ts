import type { ExternalPost } from "@asm/protocols/contracts";

export const mediaSafetyPost = (id: string, media = true): ExternalPost => ({
  author: {
    displayName: "Artist",
    handle: "artist.test",
    id: "did:plc:artist",
    labels: [],
    source: "bluesky",
    upstreamCounts: {},
    url: "https://bsky.app/profile/artist.test",
  },
  createdAt: new Date().toISOString(),
  id,
  indexedAt: new Date().toISOString(),
  labels: [],
  languages: ["en"],
  media: media
    ? [
        {
          alt: "",
          type: "image",
          url: `https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:artist/${id}`,
        },
      ]
    : [],
  revision: "cid",
  segments: [],
  source: "bluesky",
  text: "Bun boy art for a friend",
  upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
  url: "https://bsky.app/post/test",
});
