import { expect, test } from "bun:test";
import path from "node:path";

import { siteConfig } from "@asm/ui/meta/site";
import sharp from "sharp";

import { previewTitles, socialImage, socialPreview } from "./social-preview";

const names = Object.keys(previewTitles) as (keyof typeof previewTitles)[];

test("the default link preview uses the Home card", () => {
  expect(siteConfig.ogImage).toBe("/og/home.jpg");
});

test.each(names)(
  "%s publishes the same labeled artwork to Open Graph and X",
  async (name) => {
    const image = socialImage(name);
    const { openGraph, twitter } = socialPreview(name);
    expect(openGraph.images).toEqual([image]);
    expect(twitter.images).toEqual([image]);
    expect(twitter.card).toBe("summary_large_image");
    expect(image.url).toBe(`/og/${name}.jpg`);
    expect(image.alt).toContain(previewTitles[name]);
    const info = await sharp(
      path.join(import.meta.dir, "../../../public", image.url)
    ).metadata();
    expect(info).toMatchObject({ format: "jpeg", height: 630, width: 1200 });
    expect(info.xmpAsString).toContain("asocialmedia.cc. All rights reserved.");
    expect(info.xmpAsString).toContain(image.alt);
    expect(info.exif).toBeUndefined();
    expect(info.iptc).toBeUndefined();
  }
);
