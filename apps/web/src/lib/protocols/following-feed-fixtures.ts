import type { ExternalPost } from "@asm/protocols/contracts";

export function post(did: string, second: number): ExternalPost {
  return {
    author: {
      displayName: did,
      handle: `${did.slice(8)}`,
      id: did,
      labels: [],
      source: "bluesky",
      upstreamCounts: {},
      url: `https://bsky.app/profile/${did}`,
    },
    createdAt: new Date(Date.UTC(2026, 9, 17, 0, 0, second)).toISOString(),
    id: `at://${did}/app.bsky.feed.post/${second}`,
    indexedAt: "2026-10-17T00:00:00.000Z",
    labels: [],
    languages: [],
    media: [],
    revision: "cid",
    segments: [],
    source: "bluesky",
    text: "Live post",
    upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
    url: `https://bsky.app/profile/${did}/post/${second}`,
  };
}
