import { describe, expect, test } from "bun:test";

import { feedAvatar } from "./feed-avatar";
import {
  feedPrefetchStart,
  feedPrefetchUrls,
  newPrefetchUrls,
} from "./feed-prefetch";
import type { FeedMedia, FeedPost } from "./feed-types";
import { feedImagePixelWidth } from "./media-url";

function post(id: string, attachments: FeedMedia[]): FeedPost {
  return {
    _count: { bookmarks: 0, comments: 0, responses: 0, vote: 0 },
    attachments,
    bookmarks: [],
    createdAt: "2026-10-06T00:00:00Z",
    id,
    mentions: [],
    tags: [],
    userId: "viewer",
    vote: [],
  };
}

const API = "https://api.test";

describe("feed image prefetch", () => {
  test("metadata-only view reconciliations do not restart prefetch work", () => {
    const original = [post("p", [{ id: "image", type: "IMAGE" }])];
    const reconciled = original.map((item) => ({ ...item, viewCount: 200 }));
    expect(JSON.stringify(feedPrefetchUrls(original, API))).toBe(
      JSON.stringify(feedPrefetchUrls(reconciled, API))
    );
  });

  test("matches full quality singles, grid variants, video posters and animated originals", () => {
    expect(
      feedPrefetchUrls(
        [
          post("single", [{ id: "image", type: "IMAGE" }]),
          post("grid", [
            { id: "grid-a", type: "IMAGE" },
            { id: "grid-b", type: "IMAGE" },
          ]),
          post("video", [{ id: "clip", type: "VIDEO" }]),
          post("gif", [
            { id: "animated", mimeType: "image/gif", type: "IMAGE" },
          ]),
          post("audio", [{ id: "sound", type: "AUDIO" }]),
        ],
        API
      )
    ).toEqual([
      `${API}/api/media/image/v/lg-webp.webp?d=4&format=avif`,
      `${API}/api/media/grid-a/v/md-webp.webp?d=4&format=avif`,
      `${API}/api/media/grid-b/v/md-webp.webp?d=4&format=avif`,
      `${API}/api/media/clip?thumb=1`,
      `${API}/api/media/animated`,
    ]);
  });

  test("deduplicates URLs while keeping a bounded parallel prefetch batch", () => {
    const items = Array.from({ length: 30 }, (_, i) =>
      post(`p${i}`, [{ id: `m${i}`, type: "IMAGE" }])
    );
    expect(feedPrefetchUrls(items, API)).toHaveLength(16);
    const duplicate = post("duplicate", [{ id: "shared", type: "IMAGE" }]);
    expect(feedPrefetchUrls([duplicate, duplicate], API)).toHaveLength(1);
  });
});

test("prefetch windows move with the visible tail, including deep scrolls", () => {
  expect([-1, 0, 5, 6, 11, 120].map(feedPrefetchStart)).toEqual([
    0, 0, 0, 6, 6, 120,
  ]);
});

test("overlapping prefetch windows only request newly encountered media", () => {
  expect(newPrefetchUrls(["a", "b", "c"], ["b", "c", "d"])).toEqual(["d"]);
  expect(newPrefetchUrls(["a", "b"], ["b", "a"])).toEqual([]);
  expect(newPrefetchUrls([], ["a"])).toEqual(["a"]);
});

test("Bluesky prefetch warms display images and posters without fetching video streams or hidden media", () => {
  const image = "https://cdn.bsky.app/image";
  const poster = "https://cdn.bsky.app/poster";
  expect(
    feedPrefetchUrls(
      [
        post("photo", [{ type: "IMAGE", id: image }]),
        post("video", [
          {
            type: "VIDEO",
            id: "https://video.test/list.m3u8",
            thumbnailKey: poster,
          },
        ]),
        post("no-poster", [
          { type: "VIDEO", id: "https://video.test/other.m3u8" },
        ]),
        {
          ...post("hidden", [{ type: "IMAGE", id: "hidden" }]),
          explicitContent: true,
        },
        {
          ...post("removed", [{ type: "IMAGE", id: "removed" }]),
          moderated: true,
        },
      ],
      API
    )
  ).toEqual([image, poster]);
});

test("prefetch and display use the same avatar thumbnail and responsive image", () => {
  const avatarUrl =
    "https://cdn.bsky.app/img/avatar/plain/did:plc:test/example";
  const user = { id: "test", avatarUrl };
  const original = post("photo", [{ type: "IMAGE", id: "photo" }]);
  const item = { ...original, user };
  const width = feedImagePixelWidth({ width: 390, scale: 2 });
  expect(feedAvatar(user, API)).toEqual({
    original: avatarUrl,
    thumbnail: avatarUrl.replace("/avatar/", "/avatar_thumbnail/"),
  });
  expect(feedPrefetchUrls([item, item], API, width)).toEqual([
    feedAvatar(user, API).thumbnail,
    `${API}/api/media/photo/v/md-webp.webp?d=4&format=avif`,
  ]);
  expect(
    feedAvatar({ id: "asm", avatarUrl: "/avatars/a.png" }, API).thumbnail
  ).toBe(`${API}/avatars/a.png`);
});
