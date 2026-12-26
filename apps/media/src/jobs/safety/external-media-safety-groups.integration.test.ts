import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { EXTERNAL_MEDIA_SAFETY_VERSION, redis } from "@asm/db";
import sharp from "sharp";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run external media groups tests with bun run test --integration."
  );
}

mock.module("../../runtime/env", () => ({
  workerEnv: {
    CLASSIFIER_API_TOKEN: "configured",
    CLASSIFIER_URL: "https://classifier.test",
    EXTERNAL_CLEF_ENABLED: false,
  },
}));
let groups = 0;
mock.module("../../analyze/safety/external-image-assessment", () => ({
  assessExternalImages: () => {
    groups += 1;
    return Promise.resolve(groups === 1 ? "uncertain" : "explicit");
  },
}));
afterAll(() => redis.disconnect());

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  sharp.cache(false);
});

test("a later explicit group overrides an earlier uncertain group and receives the long cache TTL", async () => {
  const jpeg = await sharp({
    create: { background: "red", channels: 3, height: 8, width: 8 },
  })
    .jpeg()
    .toBuffer();
  globalThis.fetch = Object.assign(() => Promise.resolve(new Response(jpeg)), {
    preconnect: originalFetch.preconnect,
  });
  const { processExternalMediaSafety } =
    await import("./external-media-safety");
  const key = `external:media-safety:${EXTERNAL_MEDIA_SAFETY_VERSION}:${crypto.randomUUID().replaceAll("-", "").repeat(2)}`;
  await processExternalMediaSafety({
    images: Array.from(
      { length: 5 },
      (_, index) =>
        `https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:author/image-${index}`
    ),
    key,
    queuedAt: Date.now(),
    text: "post",
  });
  expect(groups).toBe(2);
  expect(await redis.get(key)).toBe("explicit");
  expect(await redis.ttl(key)).toBeGreaterThan(7 * 24 * 60 * 60 - 5);
  expect(await redis.ttl(key)).toBeLessThanOrEqual(7 * 24 * 60 * 60);
});
