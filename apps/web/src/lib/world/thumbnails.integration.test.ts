import { afterAll, expect, mock, spyOn, test } from "bun:test";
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
const outcomes: unknown[] = [];
mock.module("@opentelemetry/api", () => ({
  metrics: {
    getMeter: () => ({
      createCounter: (name: string) => ({
        add: (value: number, attributes: unknown) => {
          if (name === "asm.world.thumbnails") {
            outcomes.push({ value, attributes });
          }
        },
      }),
    }),
  },
}));
const { worldThumbnail, worldImageStatuses, warmWorldThumbnails } =
  await import("./thumbnails");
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

async function previewFixture() {
  const item = {
    key: "d".repeat(64),
    source: "bbc" as const,
    url: "https://example.org/replicas",
    title: crypto.randomUUID(),
    summary: "fixture",
    tags: [],
    published: Date.now(),
    author: "Publisher",
    image: "https://example.org/photo.png",
  };
  const bytes = await sharp(image).jpeg({ quality: 78 }).toBuffer();
  const reference = `world:${createHash("sha256").update(bytes).digest("hex")}`;
  const input = mediaSafetyInput([reference], `${item.title}\n${item.summary}`);
  const revision = JSON.stringify([
    item.key,
    item.image,
    item.title,
    item.summary,
  ]);
  const key = `asm:world:thumbnail:v1:${createHash("sha256").update(revision).digest("hex")}`;
  return { item, bytes, reference, input, key };
}

test.skipIf(process.env.ASM_TEST_CONTAINERS !== "1")(
  "a remote lock permits a bounded pointer wait without a second download or trusting its verdict",
  async () => {
    const { item, bytes, reference, input, key } = await previewFixture();
    const lock = `${key}:lock`;
    const stored = `asm:thumbnail:${reference}`;
    fetchImage.mockClear();
    await redis.set(lock, "peer", "EX", 15);
    await cacheRedis.set(stored, bytes, "EX", 60);
    async function publishAfterReadStarts(verdict: string) {
      await cacheRedis.del(key);
      const pending = worldThumbnail(item);
      await Bun.sleep(40);
      await cacheRedis.set(input.key, verdict, "EX", 60);
      await cacheRedis.set(key, reference, "EX", 60);
      return pending;
    }
    try {
      expect(await publishAfterReadStarts("safe")).toEqual(bytes);
      expect(await publishAfterReadStarts("explicit")).toBeNull();
      expect(fetchImage).not.toHaveBeenCalled();
      expect(await redis.get(lock)).toBe("peer");
    } finally {
      await cacheRedis.del(key, input.key, stored);
      await redis.del(lock);
    }
  }
);

test.skipIf(process.env.ASM_TEST_CONTAINERS !== "1")(
  "a corrupt pointer can be repaired through normal bounded acquisition",
  async () => {
    const { item, bytes, reference, input, key } = await previewFixture();
    fetchImage.mockClear();
    await cacheRedis.set(key, "corrupt", "EX", 60);
    await cacheRedis.set(input.key, "safe", "EX", 60);
    try {
      expect(await worldThumbnail(item)).toEqual(bytes);
      expect(fetchImage).toHaveBeenCalledTimes(1);
      expect(await cacheRedis.get(key)).toBe(reference);
    } finally {
      await cacheRedis.del(key, input.key, `asm:thumbnail:${reference}`);
      await redis.del(`${key}:lock`);
    }
  }
);

for (const fixture of [
  {
    name: "unsupported input",
    cause: "invalid_input",
    body: () => Buffer.from("not an image"),
  },
  {
    name: "corrupt PNG header",
    cause: "invalid_input",
    body: () => image.subarray(0, 20),
  },
  {
    name: "over-limit dimensions",
    cause: "pixel_limit",
    body: () =>
      sharp({
        create: {
          width: 4096,
          height: 4096,
          channels: 3,
          background: "#2563ab",
        },
      })
        .png()
        .toBuffer(),
  },
]) {
  test.skipIf(process.env.ASM_TEST_CONTAINERS !== "1")(
    `background previews suppress repeated transfers of ${fixture.name} for one revision`,
    async () => {
      const { item, key } = await previewFixture();
      outcomes.length = 0;
      fetchImage.mockClear();
      fetchImage.mockImplementationOnce(async () => ({
        body: await fixture.body(),
      }));
      try {
        await warmWorldThumbnails([item]);
        await redis.del(`${key}:lock`);
        await warmWorldThumbnails([item]);
        expect(fetchImage).toHaveBeenCalledTimes(1);
        expect(await cacheRedis.get(key)).toBe("missing");
        const ttl = await cacheRedis.ttl(key);
        expect(ttl).toBeGreaterThan(0);
        expect(ttl).toBeLessThanOrEqual(600);
        expect(
          await worldImageStatuses([
            item,
            { ...item, image: "https://example.org/new.png" },
          ])
        ).toEqual(["missing", "unknown"]);
        expect(outcomes).toEqual([
          {
            value: 1,
            attributes: {
              outcome: "error",
              stage: "transform",
              cause: fixture.cause,
              interactive: false,
            },
          },
        ]);
      } finally {
        await cacheRedis.del(key);
        await redis.del(`${key}:lock`);
      }
    }
  );
}

test.skipIf(process.env.ASM_TEST_CONTAINERS !== "1")(
  "late transform rejection preserves a peer's pointer and its current review decision",
  async () => {
    const { item, key, input, reference } = await previewFixture();
    fetchImage.mockImplementationOnce(async () => {
      await cacheRedis.set(key, reference, "EX", 60);
      await cacheRedis.set(input.key, "explicit", "EX", 60);
      return { body: Buffer.from("invalid") };
    });
    try {
      expect(await worldThumbnail(item, false)).toBeNull();
      expect(await cacheRedis.get(key)).toBe(reference);
      expect(await worldThumbnail(item)).toBeNull();
    } finally {
      await cacheRedis.del(key, input.key);
      await redis.del(`${key}:lock`);
    }
  }
);

test.skipIf(process.env.ASM_TEST_CONTAINERS !== "1")(
  "a transient transform failure remains retryable after the transfer lock expires",
  async () => {
    const { item, key, input, bytes, reference } = await previewFixture();
    outcomes.length = 0;
    fetchImage.mockClear();
    const convert = spyOn(sharp.prototype, "toBuffer").mockImplementationOnce(
      () => {
        throw new Error("timeout: 40% complete");
      }
    );
    try {
      expect(await worldThumbnail(item)).toBeNull();
      expect(outcomes).toEqual([
        {
          value: 1,
          attributes: {
            outcome: "error",
            stage: "transform",
            cause: "exception",
            interactive: true,
          },
        },
      ]);
      expect(await cacheRedis.exists(key)).toBe(0);
      await redis.del(`${key}:lock`);
      await cacheRedis.set(input.key, "safe", "EX", 60);
      expect(await worldThumbnail(item)).toEqual(bytes);
      expect(fetchImage).toHaveBeenCalledTimes(2);
    } finally {
      convert.mockRestore();
      await cacheRedis.del(key, input.key, `asm:thumbnail:${reference}`);
      await redis.del(`${key}:lock`);
    }
  }
);

test.skipIf(process.env.ASM_TEST_CONTAINERS !== "1")(
  "an abandoned lock defers a visible request without another acquisition, and negative pointers stay terminal",
  async () => {
    const { item, key } = await previewFixture();
    const lock = `${key}:lock`;
    fetchImage.mockClear();
    outcomes.length = 0;
    await redis.set(lock, "peer", "EX", 15);
    try {
      expect(await worldThumbnail(item)).toBeNull();
      expect(outcomes).toEqual([
        { value: 1, attributes: { outcome: "deferred" } },
      ]);
      await redis.del(lock);
      await cacheRedis.set(key, "missing", "EX", 60);
      expect(await worldThumbnail(item)).toBeNull();
      expect(fetchImage).not.toHaveBeenCalled();
    } finally {
      await cacheRedis.del(key);
      await redis.del(lock);
    }
  }
);
