import { expect, test } from "bun:test";
import { gzipSync } from "node:zlib";

import { decodeEnvelope, encodeEnvelope } from "./envelope";

test("large public pages round trip and small or legacy values remain readable", () => {
  const page = JSON.stringify({
    at: 1,
    value: Array.from({ length: 60 }, (_, index) => ({
      index,
      text: "Animation and illustration 🎨".repeat(20),
    })),
  });
  const packed = encodeEnvelope(page);
  expect(packed.length).toBeLessThan(page.length / 4);
  expect(decodeEnvelope(packed)).toEqual(page);
  expect(decodeEnvelope(page)).toEqual(page);
  expect(encodeEnvelope("tiny")).toBe("tiny");
});
test("invalid and oversized compressed data are cache misses", () => {
  expect(() => decodeEnvelope("gz1:abcd")).toThrow();
  const oversized = gzipSync("a".repeat(512 * 1024 + 1));
  expect(() => decodeEnvelope(`gz1:${oversized.toString("base64")}`)).toThrow();
});
