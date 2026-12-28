import { createHash } from "node:crypto";

import { cacheRedis, externalMediaSafetyInput } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import { z } from "zod";

const manifestSchema = z.object({
  source: z.string(),
  digest: z.string(),
  poster: z.string(),
});
export async function classifiedMastodonClip(
  post: ExternalPost,
  source: string,
  poster: boolean
) {
  const { key } = externalMediaSafetyInput(post);
  const prefix = `${key}:clip`;
  const [verdict, raw] = await cacheRedis.mget(key, `${prefix}:manifest`);
  if (verdict !== "safe" || !raw) {
    return null;
  }
  const manifest = manifestSchema.parse(JSON.parse(raw));
  if (source !== manifest.source) {
    return null;
  }
  const bytes = await cacheRedis.getBuffer(
    poster ? `${prefix}:poster` : prefix
  );
  if (
    !bytes?.length ||
    bytes.length > 4_194_304 ||
    createHash("sha256").update(bytes).digest("hex") !==
      (poster ? manifest.poster : manifest.digest)
  ) {
    return null;
  }
  return bytes;
}

export function clipResponse(bytes: Uint8Array, range: string | null) {
  const headers = new Headers({
    "Content-Type": "video/mp4",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
  });
  const size = bytes.length;
  let start = 0;
  let end = size - 1;
  if (range) {
    const match = /^bytes=(?<first>\d{0,10})-(?<last>\d{0,10})$/u.exec(range);
    start = match?.[1]
      ? Number(match[1])
      : Math.max(0, size - Number(match?.[2]));
    if (match?.[1] && match[2]) {
      end = Math.min(end, Number(match[2]));
    }
    if (!match || start > end || start >= size) {
      headers.set("Content-Range", `bytes */${size}`);
      return new Response(null, { headers, status: 416 });
    }
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  }
  headers.set("Content-Length", String(end - start + 1));
  return new Response(new Uint8Array(bytes.subarray(start, end + 1)), {
    headers,
    status: range ? 206 : 200,
  });
}

export async function classifiedMastodonPhoto(
  post: ExternalPost,
  source: string,
  index: number
) {
  const { key } = externalMediaSafetyInput(post);
  const [verdict, raw] = await cacheRedis.mget(key, `${key}:photos`);
  if (verdict !== "safe" || !raw) {
    return null;
  }
  const item = z
    .array(
      z.object({
        source: z.string(),
        digest: z.string().regex(/^[a-f0-9]{64}$/u),
      })
    )
    .max(4)
    .parse(JSON.parse(raw))[index];
  if (!item || source !== item.source) {
    return null;
  }
  const bytes = await cacheRedis.getBuffer(
    `asm:thumbnail:mastodon:${item.digest}`
  );
  if (
    !bytes?.length ||
    bytes.length > 196_608 ||
    createHash("sha256").update(bytes).digest("hex") !== item.digest
  ) {
    return null;
  }
  return bytes;
}
