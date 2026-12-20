import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import sharp from "sharp";

import { hasPromotionalImage } from "./promotional-image";

test.skipIf(!Bun.which("tesseract"))(
  "OCR separates a sale poster from an ordinary image",
  async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "asm-ocr-"));
    try {
      const [ad, ordinary] = await Promise.all(
        ["SHOP NOW 50% OFF", "BOOK CLUB 5 PM"].map(async (text, index) => {
          const file = path.join(dir, `${index}.jpg`);
          await sharp(
            Buffer.from(
              `<svg width="700" height="140" xmlns="http://www.w3.org/2000/svg"><rect width="700" height="140" fill="white"/><text x="30" y="90" font-family="sans-serif" font-size="54">${
                text
              }</text></svg>`
            )
          )
            .jpeg()
            .toFile(file);
          return file;
        })
      );
      expect(await hasPromotionalImage([ordinary])).toBe(false);
      expect(await hasPromotionalImage([ordinary, ad])).toBe(true);
      const outcomes: string[] = [];
      expect(
        await hasPromotionalImage(
          [path.join(dir, "missing.jpg"), ad],
          (outcome) => outcomes.push(outcome)
        )
      ).toBe(true);
      expect(outcomes).toEqual(["error", "scan"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
);
