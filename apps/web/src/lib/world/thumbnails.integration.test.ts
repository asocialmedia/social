import { afterAll, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";

import {
  cacheRedis,
  redis,
  closeQueueConnections,
  getQueue,
  EXTERNAL_MEDIA_SAFETY_QUEUE,
  mediaSafetyInput,
  releaseExternalMediaSafetyClaim,
} from "@asm/db";
import sharp from "sharp";

const image = await sharp({
  create: { width: 32, height: 16, channels: 3, background: "#2563ab" },
})
  .png()
  .toBuffer();
const fetchImage = mock(() => Promise.resolve({ body: image }));
mock.module("@/lib/link-embeds/server", () => ({
  fetchEmbedImage: fetchImage,
  resolveLinkEmbed: () => null,
}));
const { worldThumbnail, worldImageStatuses } = await import("./thumbnails");
afterAll(async () => {
  await closeQueueConnections();
  redis.disconnect();
  cacheRedis.disconnect();
});
test.skipIf(process.env.ASM_TEST_CONTAINERS !== "1")(
  "a single digest-bound JPEG reaches the queue and only verified safe bytes leave the cache",
  async () => {
    const story = {
      key: "f".repeat(64),
      source: "bbc",
      url: "https://example.org/story",
      title: crypto.randomUUID(),
      summary: "fixture",
      tags: [],
      published: Date.now(),
      author: "Publisher",
      image: "https://example.org/photo.png",
    } as const;
    const item = { ...story, tags: [] };
    const bytes = await sharp(image).jpeg({ quality: 78 }).toBuffer();
    const reference = `world:${createHash("sha256").update(bytes).digest("hex")}`;
    const key = `asm:thumbnail:${reference}`;
    const input = mediaSafetyInput(
      [reference],
      `${item.title}\n${item.summary}`
    );
    const requests = await Promise.all(
      Array.from({ length: 10 }, () => worldThumbnail(item, false))
    );
    expect(requests.every((value) => value === null)).toBe(true);
    expect(fetchImage).toHaveBeenCalledTimes(1);
    const queue = getQueue(EXTERNAL_MEDIA_SAFETY_QUEUE);
    const job = await queue.getJob(input.key.split(":").at(-1) ?? "");
    try {
      expect(job?.data.images).toEqual([reference]);
      expect(JSON.stringify(job?.data)).not.toContain("example.org");
      expect(await worldImageStatuses([item])).toEqual(["unknown"]);
      await cacheRedis.set(input.key, "explicit", "EX", 60);
      expect(await worldImageStatuses([item])).toEqual(["missing"]);
      expect(await worldThumbnail(item)).toBeNull();
      await cacheRedis.set(input.key, "safe", "EX", 60);
      expect(
        await worldImageStatuses([item, { ...item, title: "different" }, item])
      ).toEqual(["ready", "unknown", "ready"]);
      expect(await worldThumbnail(item)).toEqual(bytes);
      expect(await cacheRedis.pexpire(input.key, 20)).toBe(1);
      await Bun.sleep(60);
      expect(await cacheRedis.exists(input.key)).toBe(0);
      expect(await worldImageStatuses([item])).toEqual(["unknown"]);
      const pending = Promise.all(
        Array.from({ length: 6 }, () => worldThumbnail(item))
      );
      await Bun.sleep(100);
      await cacheRedis.set(input.key, "explicit", "EX", 60);
      expect(await pending).toEqual(Array.from({ length: 6 }, () => null));
      expect(fetchImage).toHaveBeenCalledTimes(1);
      await cacheRedis.del(input.key);
      const waiting = worldThumbnail(item);
      await Bun.sleep(100);
      await cacheRedis.set(input.key, "safe", "EX", 60);
      expect(await waiting).toEqual(bytes);
      expect(fetchImage).toHaveBeenCalledTimes(1);
      await cacheRedis.set(key, "modified", "EX", 60);
      expect(await worldThumbnail(item)).toBeNull();
    } finally {
      if (job) {
        await releaseExternalMediaSafetyClaim(job.data);
        await job.remove();
      }
      await cacheRedis.del(input.key, key);
    }
  }
);

test.skipIf(process.env.ASM_TEST_CONTAINERS !== "1")(
  "a visible thumbnail joins a pending background download and rechecks its own safety verdict",
  async () => {
    const item = {
      key: "b".repeat(64),
      source: "bbc" as const,
      url: "https://example.org/simultaneous",
      title: crypto.randomUUID(),
      summary: "fixture",
      tags: [],
      published: Date.now(),
      author: "Publisher",
      image: "https://example.org/photo.png",
    };
    const bytes = await sharp(image).jpeg({ quality: 78 }).toBuffer();
    const reference = `world:${createHash("sha256").update(bytes).digest("hex")}`;
    const input = mediaSafetyInput(
      [reference],
      `${item.title}\n${item.summary}`
    );
    const started = Promise.withResolvers<null>();
    const pending = Promise.withResolvers<{ body: Buffer }>();
    fetchImage.mockClear();
    fetchImage.mockImplementationOnce(() => {
      started.resolve(null);
      return pending.promise;
    });
    await cacheRedis.set(input.key, "safe", "EX", 60);
    try {
      const warm = worldThumbnail(item, false);
      await started.promise;
      const visible = worldThumbnail(item);
      // Flush reads while the acquisition lock is held by the warmer.
      await cacheRedis.ping();
      await redis.ping();
      pending.resolve({ body: image });
      expect(await warm).toBeNull();
      expect(await visible).toEqual(bytes);
      expect(fetchImage).toHaveBeenCalledTimes(1);
      await cacheRedis.set(input.key, "explicit", "EX", 60);
      expect(await worldThumbnail(item)).toBeNull();
    } finally {
      pending.resolve({ body: image });
      await cacheRedis.del(input.key, `asm:thumbnail:${reference}`);
    }
  }
);
