import { describe, expect, test } from "bun:test";

import { imageCachePolicy } from "./image-cache";

describe("imageCachePolicy", () => {
  test("keeps normal images in memory and disk", () => {
    expect(imageCachePolicy("https://cdn.test/avatar.jpg")).toBe("memory-disk");
    expect(imageCachePolicy("/api/media/photo")).toBe("memory-disk");
  });

  test("Mastodon avatars, banners, attachments and posters bypass both caches", () => {
    for (const suffix of [
      "image?kind=avatar",
      "image?kind=banner",
      "attachment?uri=fixture",
      "attachment?uri=fixture&poster=1",
    ]) {
      const path = `/api/protocols/mastodon/${suffix}`;
      expect(imageCachePolicy(path)).toBe("none");
      expect(imageCachePolicy(`https://asm.test${path}`)).toBe("none");
    }
  });

  test("keeps GIF originals out of disk", () => {
    expect(imageCachePolicy("https://cdn.test/loop.gif")).toBe("memory");
    expect(imageCachePolicy("https://cdn.test/loop.GIF?width=800")).toBe(
      "memory"
    );
    expect(imageCachePolicy("https://cdn.test/no-extension", true)).toBe(
      "memory"
    );
  });
});
