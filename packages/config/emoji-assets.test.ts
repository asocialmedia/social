import { expect, mock, test } from "bun:test";
import { existsSync } from "node:fs";

import { prepareEmojiAssets } from "./emoji-assets.cjs";

test("the picker uses package images for recent emoji and keeps Unicode as its fallback", async () => {
  prepareEmojiAssets();
  const face = "@sableclient/twemoji-assets/72x72/1fae0.png";
  const hands = "@sableclient/twemoji-assets/72x72/1faf6-1f3ff.png";
  expect(existsSync(new URL(import.meta.resolve(face)))).toBe(true);
  expect(existsSync(new URL(import.meta.resolve(hands)))).toBe(true);
  mock.module(face, () => ({
    default: { src: "/_next/static/media/face.123.png" },
  }));
  mock.module(hands, () => ({
    default: { src: "/_next/static/media/hands.456.png" },
  }));
  const { loadPickerCatalog, loadReactionCatalog } =
    await import("@asm/messages");
  const catalog = await loadPickerCatalog();
  expect(catalog.artwork?.("🫠")).toBe("/_next/static/media/face.123.png");
  expect(catalog.artwork?.("🫶🏿")).toBe("/_next/static/media/hands.456.png");
  expect(catalog.artwork?.("😀")).toBeUndefined();
  expect(catalog.artwork?.("unknown")).toBeUndefined();
  const server = await loadReactionCatalog();
  expect(server.artwork).toBeUndefined();
  expect(server.allowed.has("🫶🏿")).toBe(true);
});
