import { describe, expect, test } from "bun:test";

import {
  DEFAULT_AVATARS,
  getDefaultAvatar,
  getMediaImageUrl,
  getMediaImageSrcSet,
  getMediaProxyUrl,
  getMediaVariantUrl,
  getMediaVideoUrl,
  getMessageMediaVariantUrl,
  getSecureImageUrl,
  pickMessageImageVariant,
  toAppProxyUrl,
} from "./image-url";

describe("pickMessageImageVariant", () => {
  test("picks the largest rung the source can actually produce", () => {
    expect(pickMessageImageVariant(null)).toBe("thumb-webp.webp");
    expect(pickMessageImageVariant()).toBe("thumb-webp.webp");
    expect(pickMessageImageVariant(200)).toBe("thumb-webp.webp");
    expect(pickMessageImageVariant(320)).toBe("thumb-webp.webp");
    expect(pickMessageImageVariant(500)).toBe("thumb-webp.webp");
    expect(pickMessageImageVariant(640)).toBe("sm-webp.webp");
    expect(pickMessageImageVariant(704)).toBe("sm-webp.webp");
    expect(pickMessageImageVariant(800)).toBe("md-webp.webp");
    // Capped at md: chat bubbles never render wider than a few hundred px,
    // and requesting a rung above the source would miss and waste the win.
    expect(pickMessageImageVariant(1600)).toBe("md-webp.webp");
  });
});

describe("getMessageMediaVariantUrl", () => {
  test("rewrites our proxy paths to a sized derivative", () => {
    expect(getMessageMediaVariantUrl("/api/media/cm123abc", 704)).toBe(
      "/api/media/cm123abc/v/sm-webp.webp?d=4"
    );
    expect(getMessageMediaVariantUrl("/api/media/cm123abc", null)).toBe(
      "/api/media/cm123abc/v/thumb-webp.webp?d=4"
    );
  });

  test("tolerates a query string on the original path", () => {
    expect(
      getMessageMediaVariantUrl("/api/media/cm123abc?download=true", 800)
    ).toBe("/api/media/cm123abc/v/md-webp.webp?d=4");
  });

  test("returns null for external or malformed urls", () => {
    expect(
      getMessageMediaVariantUrl("https://cdn.example.com/a.png", 500)
    ).toBeNull();
    expect(getMessageMediaVariantUrl("/api/other/abc", 500)).toBeNull();
    expect(getMessageMediaVariantUrl("/api/media/", 500)).toBeNull();
    expect(
      getMessageMediaVariantUrl("/api/media/../../etc/passwd", 500)
    ).toBeNull();
  });
});

describe("getDefaultAvatar", () => {
  test("returns a valid default avatar URL", () => {
    expect(DEFAULT_AVATARS).toContain(getDefaultAvatar());
    expect(DEFAULT_AVATARS).toContain(getDefaultAvatar("user-123"));
    expect(DEFAULT_AVATARS).toContain(getDefaultAvatar("user-456"));
  });

  test("returns deterministic result for the same seed", () => {
    expect(getDefaultAvatar("user-123")).toBe(getDefaultAvatar("user-123"));
    expect(getDefaultAvatar("arya_yadawwww")).toBe(
      getDefaultAvatar("arya_yadawwww")
    );
  });
});

describe("getSecureImageUrl & toAppProxyUrl", () => {
  test("rewrites raw object storage avatar URLs to app proxy paths", () => {
    const rawUrl =
      "http://localhost:9090/uploads/avatars/cmsoxce3j0003m4vngsw7r7ay/1786565964201-avatar.png";
    expect(getSecureImageUrl(rawUrl)).toBe(
      "/api/users/avatar/cmsoxce3j0003m4vngsw7r7ay/image?v=1786565964201-avatar.png"
    );
    expect(toAppProxyUrl(rawUrl)).toBe(
      "/api/users/avatar/cmsoxce3j0003m4vngsw7r7ay/image?v=1786565964201-avatar.png"
    );
  });

  test("rewrites URL-encoded object storage avatar URLs (%2F) to app proxy paths", () => {
    const encodedUrl =
      "http://localhost:9090/uploads/avatars%2Fcmsoxce3j0003m4vngsw7r7ay%2F1786565964201-392.png";
    expect(getSecureImageUrl(encodedUrl)).toBe(
      "/api/users/avatar/cmsoxce3j0003m4vngsw7r7ay/image?v=1786565964201-392.png"
    );
    expect(toAppProxyUrl(encodedUrl)).toBe(
      "/api/users/avatar/cmsoxce3j0003m4vngsw7r7ay/image?v=1786565964201-392.png"
    );
  });

  test("rewrites object storage banner URLs to app banner proxy paths", () => {
    const bannerUrl =
      "http://localhost:9090/uploads/banners%2Fcmsoxce3j0003m4vngsw7r7ay%2F1786565964201-banner.png";
    expect(getSecureImageUrl(bannerUrl)).toBe(
      "/api/users/banner/cmsoxce3j0003m4vngsw7r7ay/image?v=1786565964201-banner.png"
    );
    expect(toAppProxyUrl(bannerUrl)).toBe(
      "/api/users/banner/cmsoxce3j0003m4vngsw7r7ay/image?v=1786565964201-banner.png"
    );
  });

  test("returns empty string when input is empty or null", () => {
    expect(getSecureImageUrl("")).toBe("");
    expect(toAppProxyUrl(null)).toBe("");
    expect(toAppProxyUrl()).toBe("");
  });

  test("leaves external image URLs intact without causing SSR hydration mismatches", () => {
    const externalUrl = "https://images.unsplash.com/photo-12345";
    expect(getSecureImageUrl(externalUrl)).toBe(externalUrl);
  });

  test("normalizes absolute default avatar URLs to relative static asset paths", () => {
    const defaultAvatar = "https://asocialmedia.cc/avatars/default-2.png";
    expect(getSecureImageUrl(defaultAvatar)).toBe("/avatars/default-2.png");
    expect(toAppProxyUrl(defaultAvatar)).toBe("/avatars/default-2.png");

    const localhostAvatar = "http://localhost:3000/avatars/default-1.png";
    expect(getSecureImageUrl(localhostAvatar)).toBe("/avatars/default-1.png");
    expect(toAppProxyUrl(localhostAvatar)).toBe("/avatars/default-1.png");
  });

  test("normalizes absolute app proxy avatar and banner URLs to relative proxy paths", () => {
    const absAvatarUrl =
      "https://asocialmedia.cc/api/users/avatar/cmsoqgm0f000001qoz22kys9b/image?v=0ca06123";
    expect(getSecureImageUrl(absAvatarUrl)).toBe(
      "/api/users/avatar/cmsoqgm0f000001qoz22kys9b/image?v=0ca06123"
    );
    expect(toAppProxyUrl(absAvatarUrl)).toBe(
      "/api/users/avatar/cmsoqgm0f000001qoz22kys9b/image?v=0ca06123"
    );

    const absBannerUrl =
      "https://asocialmedia.cc/api/users/banner/cmsoqgm0f000001qoz22kys9b/image?v=51447097";
    expect(getSecureImageUrl(absBannerUrl)).toBe(
      "/api/users/banner/cmsoqgm0f000001qoz22kys9b/image?v=51447097"
    );
    expect(toAppProxyUrl(absBannerUrl)).toBe(
      "/api/users/banner/cmsoqgm0f000001qoz22kys9b/image?v=51447097"
    );
  });

  test("does not modify relative default avatar paths", () => {
    expect(getSecureImageUrl("/avatars/default-1.png")).toBe(
      "/avatars/default-1.png"
    );
    expect(toAppProxyUrl("/avatars/default-1.png")).toBe(
      "/avatars/default-1.png"
    );
  });

  test("builds media proxy URL with thumbnail parameter for videos with thumbnails", () => {
    expect(
      getMediaProxyUrl({
        id: "media123",
        thumbnailKey: "media/thumb-123.jpg",
        type: "VIDEO",
      })
    ).toBe("/api/media/media123?thumb=1");
  });

  test("feed images request the 800px WebP derivative through the variant route", () => {
    expect(
      getMediaProxyUrl({
        id: "media456",
        mimeType: "image/jpeg",
        thumbnailKey: null,
        type: "IMAGE",
      })
    ).toBe("/api/media/media456/v/md-webp.webp?d=4");

    expect(
      getMediaProxyUrl({
        id: "media789",
        mimeType: "image/png",
        thumbnailKey: null,
        type: "IMAGE",
      })
    ).toBe("/api/media/media789/v/md-webp.webp?d=4");
  });

  test("animated GIFs bypass the variant route so their animation survives", () => {
    expect(
      getMediaProxyUrl({
        id: "mediaGif",
        mimeType: "image/gif",
        thumbnailKey: null,
        type: "IMAGE",
      })
    ).toBe("/api/media/mediaGif");
  });

  test("video playback prefers the progressive MP4 derivative", () => {
    expect(getMediaVideoUrl("mediaVid")).toBe(
      "/api/media/mediaVid/v/mp4-h264.mp4?d=4"
    );
    // Variant URLs are always safe: the route falls back to the published
    // original when the derivative has not been generated.
    expect(getMediaVariantUrl("mediaX", "lg-webp.webp")).toBe(
      "/api/media/mediaX/v/lg-webp.webp?d=4"
    );
  });

  test("getMediaImageUrl requests any derivative size with GIF passthrough", () => {
    expect(
      getMediaImageUrl({ id: "m1", mimeType: "image/jpeg" }, "lg-webp.webp")
    ).toBe("/api/media/m1/v/lg-webp.webp?d=4");
    expect(
      getMediaImageUrl(
        { id: "m2", mimeType: "image/png" },
        "orig-img-webp.webp"
      )
    ).toBe("/api/media/m2/v/orig-img-webp.webp?d=4");
    // Animated GIFs keep their original bytes at every requested size.
    expect(
      getMediaImageUrl(
        { id: "m3", mimeType: "image/gif" },
        "orig-img-webp.webp"
      )
    ).toBe("/api/media/m3");
  });
});

test("Mastodon media keeps its private revision-bound URL in grids and the viewer", () => {
  const id =
    "/api/protocols/mastodon/attachment?uri=fixture&revision=edit&index=0";
  expect(getMediaImageUrl({ id }, "lg-webp.webp")).toBe(id);
  expect(getMediaProxyUrl({ id })).toBe(id);
  expect(getMediaImageSrcSet({ id })).toBeUndefined();
});
