import { describe, expect, test } from "bun:test";

import { feedAvatar } from "./feed-avatar";
import {
  createFeedPrefetchQueue,
  feedPrefetchStart,
  feedPrefetchUrls,
  newPrefetchUrls,
} from "./feed-prefetch";
import type { FeedMedia, FeedPost } from "./feed-types";
import { feedImagePixelWidth, mediaImageUrl } from "./media-url";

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

test("a Bluesky single prefetches its feed preview while the viewer keeps the original", () => {
  const id = "https://cdn.bsky.app/img/feed_fullsize/plain/author/photo@jpeg";
  const thumbnailKey =
    "https://cdn.bsky.app/img/feed_thumbnail/plain/author/photo@jpeg";
  const media: FeedMedia = { id, thumbnailKey, type: "IMAGE" };
  expect(feedPrefetchUrls([post("photo", [media])], API)).toEqual([
    thumbnailKey,
  ]);
  expect(mediaImageUrl(API, media)).toBe(id);
  expect(
    feedPrefetchUrls(
      [post("other", [{ ...media, thumbnailKey: "private-key" }])],
      API
    )
  ).toEqual([id]);
});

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
    0, 1, 6, 7, 12, 121,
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

test("a dense window starts after the last visible grid and includes guarded RSS thumbnails", () => {
  const grids = Array.from({ length: 8 }, (_, row) =>
    post(
      String(row),
      Array.from({ length: 4 }, (_cell, column) => ({
        id: `${row}-${column}`,
        type: "IMAGE" as const,
      }))
    )
  );
  const key = "f".repeat(64);
  const urls = feedPrefetchUrls(
    [{ worldKey: key }, ...grids.slice(feedPrefetchStart(5))],
    API
  );
  expect(urls[0]).toBe(`${API}/api/world/image?key=${key}`);
  expect(urls[1]).toContain("/media/6-0/");
  expect(urls).toHaveLength(9);
});

test("flings replace pending work, deduplicate overlaps and only retry failed URLs", async () => {
  const calls: string[] = [];
  const pending = new Map<string, (ok: boolean) => void>();
  const prefetch = createFeedPrefetchQueue((url) => {
    calls.push(url);
    const { promise, resolve } = Promise.withResolvers<boolean>();
    pending.set(url, resolve);
    return promise;
  });
  prefetch(["a", "b", "c", "d", "obsolete"]);
  expect(calls).toEqual(["a", "b", "c", "d"]);
  prefetch(["b", "c", "next", "last"]);
  pending.get("a")?.(true);
  pending.get("b")?.(false);
  await Bun.sleep(0);
  expect(calls).toEqual(["a", "b", "c", "d", "next", "last"]);
  pending.get("c")?.(true);
  pending.get("d")?.(true);
  await Bun.sleep(0);
  prefetch(["b", "c", "next", "last"]);
  expect(calls.slice(6)).toEqual(["b"]);
  prefetch(["u", "v", "w", "x"]);
  prefetch([]);
  pending.get("next")?.(true);
  await Bun.sleep(0);
  expect(calls.at(-1)).toBe("u");
});
