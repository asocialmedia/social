import { gzipSync, gunzipSync } from "node:zlib";

const prefix = "gz1:";
const ceiling = 512 * 1024;

// Compress large JSON pages only. Small metadata stays readable without
// paying for a codec, and existing uncompressed values keep their TTL.
export function encodeEnvelope(payload: string) {
  if (payload.length < 4096 || payload.length > ceiling) {
    return payload;
  }
  const bytes = Buffer.from(payload);
  if (bytes.length > ceiling) {
    return payload;
  }
  const packed = prefix + gzipSync(bytes, { level: 1 }).toString("base64");
  return packed.length < bytes.length * 0.85 ? packed : payload;
}

export function decodeEnvelope(cached: string) {
  if (!cached.startsWith(prefix)) {
    return cached;
  }
  if (cached.length > ceiling) {
    throw new Error("Oversized cache envelope");
  }
  return gunzipSync(Buffer.from(cached.slice(prefix.length), "base64"), {
    maxOutputLength: ceiling,
  }).toString("utf-8");
}
