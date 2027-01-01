import { expect, test } from "bun:test";

import {
  canBlurExplicitCover,
  coverPlaceholder,
  isPrivateCoverRequest,
  explicitCoverUrl,
  supportsExplicitBlur,
} from "./explicit-cover";

test("explicit GIFs use a still derivative rather than the animated original", () => {
  expect(
    explicitCoverUrl("https://example.test", {
      id: "gif",
      mimeType: "image/gif",
      type: "IMAGE",
    })
  ).toBe("https://example.test/api/media/gif/v/md-webp.webp?d=4");
  expect(
    explicitCoverUrl("https://example.test", { id: "video", type: "VIDEO" })
  ).toBe("https://example.test/api/media/video?thumb=1");
  expect(
    explicitCoverUrl("https://example.test", { id: "audio", type: "AUDIO" })
  ).toBeNull();
});

test("an animated fallback stays concealed when a still derivative is unavailable", () => {
  expect(canBlurExplicitCover({ isAnimated: true, mediaType: null })).toBe(
    false
  );
  expect(canBlurExplicitCover({ mediaType: "image/gif" })).toBe(false);
  expect(
    canBlurExplicitCover({ isAnimated: false, mediaType: "image/webp" })
  ).toBe(true);
  expect(supportsExplicitBlur("android", 30)).toBe(false);
  expect(supportsExplicitBlur("android", 31)).toBe(true);
  expect(supportsExplicitBlur("android", 36)).toBe(true);
  expect(supportsExplicitBlur("ios", "18")).toBe(true);
});

test("a concealed Bluesky video parent uses its poster rather than the HLS playlist", () => {
  expect(
    explicitCoverUrl("https://example.test", {
      id: "https://video.bsky.app/playlist.m3u8",
      thumbnailKey: "https://video.bsky.app/thumbnail.jpg",
      type: "VIDEO",
    })
  ).toBe("https://video.bsky.app/thumbnail.jpg");
  expect(
    explicitCoverUrl("https://example.test", {
      id: "https://video.bsky.app/playlist.m3u8",
      type: "VIDEO",
    })
  ).toBeNull();
});

test("only exact same-origin media variants and posters receive viewer credentials", () => {
  const base = "https://example.test";
  for (const type of ["IMAGE", "VIDEO"]) {
    const uri = explicitCoverUrl(base, { id: "abc-123", type });
    expect(isPrivateCoverRequest(uri ?? "", base)).toBe(true);
  }
  for (const uri of [
    "https://example.test.example.org/api/media/abc?thumb=1",
    "https://cdn.bsky.app/photo.jpg",
    `${base}/api/media/abc?thumb=1&redirect=elsewhere`,
    `${base}/api/media/../users?thumb=1`,
    `${base}/api/media/abc%2Fxyz?thumb=1`,
    `${base}/api/protocols/mastodon/attachment?id=abc`,
    `${base}/api/media/abc/v/hls/master.m3u8`,
  ]) {
    expect(isPrivateCoverRequest(uri, base)).toBe(false);
  }
});

test("only bounded inline raster previews can replace the poster fetch", () => {
  const preview = "data:image/webp;base64,AAAA";
  expect(coverPlaceholder(preview)).toBe(preview);
  for (const input of [
    undefined,
    null,
    "https://cdn.test/image",
    "data:image/svg+xml;base64,AAAA",
    preview + "x".repeat(33_000),
  ]) {
    expect(coverPlaceholder(input)).toBeNull();
  }
});
