import { expect, test } from "bun:test";

import { computeFileSha256 } from "./media-upload-client";

test("computes the SHA-256 of a known file", async () => {
  const file = new File(["hello world"], "hello.txt", { type: "text/plain" });
  expect(await computeFileSha256(file)).toBe(
    "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9"
  );
});
