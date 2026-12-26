import { afterAll, expect, mock, test } from "bun:test";

import { cacheRedis, externalMediaSafetyInput, promotionPolicy } from "@asm/db";
import { externalPostSchema } from "@asm/protocols/discovery";
import sharp from "sharp";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Requires disposable Redis");
}
const settings = { CLEF_ENABLED: true, EXTERNAL_CLEF_ENABLED: false };
mock.module("../../runtime/env", () => ({ workerEnv: settings }));
const calls: string[] = [];
mock.module("../../analyze/classification/clef", () => ({
  ClefDeferredError: class extends Error {},
  evaluateClef: async ({
    text,
    imagePaths,
  }: {
    text: string;
    imagePaths: string[];
  }) => {
    const meta = await sharp(imagePaths[0]).metadata();
    if (!meta.width) {
      throw new Error("Missing image");
    }
    calls.push(text);
    return {
      probabilities: {
        commercial: 0.99,
        solicitation: 0.98,
        creative: 0.99,
        editorial: 0.01,
      },
    };
  },
}));
const { observeInventory } = await import("./promotion-analysis");
const original = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = original;
  cacheRedis.disconnect();
});
function imagePost(text: string) {
  const id = crypto.randomUUID();
  return externalPostSchema.parse({
    author: {
      displayName: "Artist",
      handle: "artist.bsky.social",
      id: "did:plc:artist",
      labels: [],
      source: "bluesky",
      upstreamCounts: {},
      url: "https://bsky.app/profile/did:plc:artist",
    },
    createdAt: new Date().toISOString(),
    indexedAt: new Date().toISOString(),
    id: `at://did:plc:artist/app.bsky.feed.post/${id}`,
    labels: [],
    languages: ["en"],
    media: [
      {
        type: "image",
        alt: "Poster",
        url: `https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:artist/${id}`,
      },
    ],
    revision: id,
    segments: [{ text }],
    source: "bluesky",
    text,
    upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
    url: `https://bsky.app/profile/did:plc:artist/post/${id}`,
  });
}
test("visual inference respects opt-in, prior safety, editorial context and batch limits", async () => {
  const lock = "promotion:v1:inventory-lock";
  const protectedPost = imagePost("My review of this poster");
  const offers = [1, 2, 3].map((i) =>
    imagePost(`New ${i} @name https://example.org`)
  );
  const posts = [protectedPost, ...offers];
  const jpg = await sharp({
    create: { width: 40, height: 40, channels: 3, background: "white" },
  })
    .jpeg()
    .toBuffer();
  let downloads = 0;
  globalThis.fetch = Object.assign(() => {
    downloads += 1;
    return Promise.resolve(
      new Response(new Uint8Array(jpg), {
        headers: { "content-type": "image/jpeg" },
      })
    );
  }, original);
  await cacheRedis.del(lock);
  await observeInventory(posts);
  expect(downloads).toBe(0);
  settings.EXTERNAL_CLEF_ENABLED = true;
  await cacheRedis.del(lock);
  await observeInventory(posts);
  expect(downloads).toBe(0);
  await Promise.all(
    posts.map((post) =>
      cacheRedis.set(externalMediaSafetyInput(post).key, "safe", "EX", 60)
    )
  );
  await cacheRedis.del(lock);
  await observeInventory(posts);
  await observeInventory(posts);
  expect(downloads).toBe(2);
  expect(calls.map((text) => text.trim())).toEqual(["New 1", "New 2"]);
  const result = await promotionPolicy(posts);
  expect([...result.suppressed]).toEqual(
    offers.slice(0, 2).map((post) => post.id)
  );
});
