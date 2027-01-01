import { expect, test } from "bun:test";

import { videoPosterUrl } from "./media-url";

const api = "https://asm.example";

test("videoPosterUrl returns null for remote videos without a thumbnail", () => {
  expect(
    videoPosterUrl(api, { id: "https://video.bsky.app/playlist.m3u8" })
  ).toBeNull();
  expect(
    videoPosterUrl(api, { id: "https://example.org/video.mp4" })
  ).toBeNull();
  expect(
    videoPosterUrl(api, {
      id: "https://video.bsky.app/playlist.m3u8",
      thumbnailKey: "https://video.bsky.app/poster.jpg",
    })
  ).toBe("https://video.bsky.app/poster.jpg");
});

test("videoPosterUrl resolves native and Mastodon video posters", () => {
  expect(videoPosterUrl(api, { id: "clip-123" })).toBe(
    `${api}/api/media/clip-123?thumb=1`
  );
  expect(
    videoPosterUrl(api, { id: "/api/protocols/mastodon/attachment?id=42" })
  ).toBe(`${api}/api/protocols/mastodon/attachment?id=42&poster=1`);
});
