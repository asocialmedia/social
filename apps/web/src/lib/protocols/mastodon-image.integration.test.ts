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
