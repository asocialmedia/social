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
const { mastodonImage } = await import("./mastodon-image");
afterAll(async () => {
  await closeQueueConnections();
  redis.disconnect();
  cacheRedis.disconnect();
});
test.skipIf(process.env.ASM_TEST_CONTAINERS !== "1")(
  "avatar and banner loads require a verdict on the exact bytes and never queue the profile URL",
  async () => {
    const actor = "https://mastodon.social/users/alice";
    const url = `https://files.mastodon.social/accounts/avatars/000/001/002/original/${crypto.randomUUID()}.png`;
    expect(
      await mastodonImage(actor, url.replace("files.", "unapproved."), false)
    ).toBeNull();
    expect(
      await mastodonImage("https://other.social/users/alice", url, false)
    ).toBeNull();
    expect(await mastodonImage(actor, url, true)).toBeNull();
    expect(fetchImage).not.toHaveBeenCalled();
    const bytes = await sharp(image).jpeg({ quality: 82 }).toBuffer();
    const reference = `mastodon:${createHash("sha256").update(bytes).digest("hex")}`;
    const key = `asm:thumbnail:${reference}`;
    const input = mediaSafetyInput([reference], "");
    const requests = await Promise.all(
      Array.from({ length: 8 }, () => mastodonImage(actor, url, false))
    );
    expect(requests.every((v) => v === null)).toBe(true);
    expect(fetchImage).toHaveBeenCalledTimes(1);
    const job = await getQueue(EXTERNAL_MEDIA_SAFETY_QUEUE).getJob(
      input.key.split(":").at(-1) ?? ""
    );
    try {
      expect(job?.data.images).toEqual([reference]);
      expect(JSON.stringify(job?.data)).not.toContain("mastodon.social");
      await cacheRedis.set(input.key, "explicit", "EX", 60);
      expect(await mastodonImage(actor, url, false)).toBeNull();
      await cacheRedis.set(input.key, "safe", "EX", 60);
      expect(await mastodonImage(actor, url, false)).toEqual(bytes);
      expect(
        await mastodonImage(actor, url.replace("avatars", "headers"), true)
      ).toEqual(bytes);
      await cacheRedis.set(key, "tampered", "EX", 60);
      expect(await mastodonImage(actor, url, false)).toBeNull();
    } finally {
      if (job) {
        await releaseExternalMediaSafetyClaim(job.data);
        await job.remove();
      }
      await cacheRedis.del(input.key, key);
    }
  },
  12_000
);

test.skipIf(process.env.ASM_TEST_CONTAINERS !== "1")(
  "a second Lemmy reader waits for the writer and checks the verdict for its own context",
  async () => {
    const { protocolThumbnail } = await import("./guarded-protocol-image");
    const url = `https://example.org/${crypto.randomUUID()}.png`;
    const bytes = await sharp(image).jpeg({ quality: 82 }).toBuffer();
    const reference = `lemmy:${createHash("sha256").update(bytes).digest("hex")}`;
    const pointer = `asm:lemmy:asset:${createHash("sha256")
      .update(JSON.stringify([url, false, true]))
      .digest("hex")}`;
    const writer = mediaSafetyInput([reference], "writer");
    const reader = mediaSafetyInput([reference], "reader");
    const key = `asm:thumbnail:${reference}`;
    const calls = fetchImage.mock.calls.length;
    try {
      await redis.set(`${pointer}:lock`, "1", "EX", 10);
      await cacheRedis.set(writer.key, "safe", "EX", 10);
      await cacheRedis.set(reader.key, "explicit", "EX", 10);
      const waiting = protocolThumbnail("lemmy", url, false, "reader");
      await Bun.sleep(45);
      await cacheRedis.set(key, bytes, "EX", 10);
      await cacheRedis.set(pointer, reference, "EX", 10);
      expect(await waiting).toEqual({ bytes: null, reason: "explicit" });
      const approved = await protocolThumbnail("lemmy", url, false, "writer");
      expect(approved.bytes).toEqual(bytes);
      expect(fetchImage.mock.calls.length).toBe(calls);
    } finally {
      await cacheRedis.del(pointer, key, writer.key, reader.key);
      await redis.del(`${pointer}:lock`);
    }
  }
);
