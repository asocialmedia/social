import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

import {
  redis,
  cacheRedis,
  externalMediaVerdicts,
  mediaSafetyInput,
} from "@asm/db";
import { consumeSourceBudget } from "@asm/protocols/discovery";
import sharp from "sharp";

import { fetchEmbedImage } from "@/lib/link-embeds/server";

type ImageSource = "lemmy" | "mastodon";
const digest = (data: string | Uint8Array) =>
  createHash("sha256").update(data).digest("hex");
const queues = {
  lemmy: new Map<string, Promise<Buffer | null>>(),
  mastodon: new Map<string, Promise<Buffer | null>>(),
};
async function load(
  source: ImageSource,
  url: string,
  banner: boolean,
  text: string | undefined
) {
  const inputKey =
    source === "lemmy"
      ? JSON.stringify([url, banner, text !== undefined])
      : url;
  const pointer = `asm:${source}:asset:${digest(inputKey)}`;
  let reference = await cacheRedis.get(pointer);
  if (!reference) {
    if (
      source === "lemmy" &&
      (await consumeSourceBudget(
        redis,
        `ratelimit:lemmy:image:${digest(new URL(url).hostname)}`,
        { limit: 30, burst: 10 }
      ))
    ) {
      return null;
    }
    const allowed = await redis.eval(
      `
if tonumber(redis.call('GET',KEYS[1]) or '0')>=36 then return 0 end
if not redis.call('SET',KEYS[2],'1','EX',10,'NX') then return 0 end
if redis.call('INCR',KEYS[1])==1 then redis.call('EXPIRE',KEYS[1],60) end
return 1`,
      2,
      `asm:${source}:downloads`,
      `${pointer}:lock`
    );
    if (allowed !== 1) {
      return null;
    }
    const image = await fetchEmbedImage(url, 0);
    if (!image || image.body.length > 2 * 1024 * 1024) {
      return null;
    }
    const postImage =
      source === "lemmy"
        ? !banner && text !== undefined
        : url.includes("/media_attachments/");
    const height = banner ? 600 : 256;
    const render = (width: number, maxHeight: number, quality: number) =>
      sharp(image.body, { limitInputPixels: 16_000_000 })
        .rotate()
        .resize(width, maxHeight, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality })
        .timeout({ seconds: 3 })
        .toBuffer();
    let bytes = await render(
      banner || (source === "lemmy" && postImage) ? 1200 : 256,
      postImage ? 1200 : height,
      82
    );
    if (postImage && bytes.length > 196_608) {
      bytes = await render(768, 768, 75);
    }
    if (bytes.length > 196_608) {
      return null;
    }
    reference = `${source}:${digest(bytes)}`;
    await cacheRedis.set(`asm:thumbnail:${reference}`, bytes, "EX", 120);
    await cacheRedis.set(pointer, reference, "EX", 90);
  }
  if (
    !reference.startsWith(`${source}:`) ||
    !/^(?:mastodon|lemmy):[a-f0-9]{64}$/u.test(reference)
  ) {
    return null;
  }
  const input = mediaSafetyInput([reference], text?.slice(0, 8000) ?? "");
  const verdicts = await externalMediaVerdicts([input], { enqueueLimit: 1 });
  let verdict = verdicts.get(input.key);
  for (const ms of [150, 300, 600, 1200, 1800]) {
    if (verdict) {
      break;
    }
    // oxlint-disable-next-line no-await-in-loop -- Keep image loads separate from feed latency while the media worker classifies these exact bytes.
    await delay(ms);
    // oxlint-disable-next-line no-await-in-loop -- Stop after the first decision.
    verdict = await cacheRedis.get(input.key);
  }
  if (verdict !== "safe") {
    return null;
  }
  const bytes = await cacheRedis.getBuffer(`asm:thumbnail:${reference}`);
  return bytes &&
    bytes.length <= 196_608 &&
    digest(bytes) === reference.slice(source.length + 1)
    ? bytes
    : null;
}
export async function guardedProtocolImage(
  source: ImageSource,
  url: string,
  banner: boolean,
  context?: string
) {
  const pending = queues[source];
  const key = digest(JSON.stringify([source, url, banner, context]));
  const inflight = pending.get(key);
  if (inflight) {
    return inflight;
  }
  if (pending.size >= 8) {
    return null;
  }
  const work = load(source, url, banner, context).catch(() => null);
  pending.set(key, work);
  try {
    return await work;
  } finally {
    pending.delete(key);
  }
}
