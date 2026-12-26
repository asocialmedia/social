import { base64url } from "jose";
import { z } from "zod";

const bytesPerChunk = 512 * 1024;
export const encryptedSizes = z.strictObject({
  file: z
    .number()
    .int()
    .positive()
    .max(32 * 1024 * 1024 + 65_536),
  thumbnail: z
    .number()
    .int()
    .nonnegative()
    .max(1024 * 1024 + 65_536),
});
export const filePart = z.enum(["file", "thumbnail"]);
export const chunkIndex = z.number().int().min(0).max(64);
export const chunkData = z
  .string()
  .min(1)
  .max(699_051)
  .regex(/^[a-zA-Z0-9_-]+$/u);
export const attachmentInfo = z.strictObject({
  name: z.string().min(1).max(255),
  sizes: encryptedSizes,
  descriptor: z.string().min(1).max(4096),
});
export type AttachmentInfo = z.infer<typeof attachmentInfo>;
type Part = z.infer<typeof filePart>;

export function fileTransport(
  request: <T>(command: unknown, shape: z.ZodType<T>) => Promise<T>
) {
  return {
    async upload(id: string, part: Part, encrypted: Blob) {
      for (let offset = 0; offset < encrypted.size; offset += bytesPerChunk) {
        // oxlint-disable-next-line no-await-in-loop -- Bound working memory to one encoded chunk.
        const bytes = await encrypted
          .slice(offset, offset + bytesPerChunk)
          .arrayBuffer();
        const chunk = {
          id,
          part,
          index: offset / bytesPerChunk,
          data: base64url.encode(new Uint8Array(bytes)),
        };
        // oxlint-disable-next-line no-await-in-loop -- Do not enqueue more data after a rejected write.
        await request(
          { op: "upload", chunk },
          z.strictObject({ ok: z.literal(true) })
        );
      }
    },
    async download(seq: number, part: Part, sizes: AttachmentInfo["sizes"]) {
      const length = encryptedSizes.parse(sizes)[part];
      if (!length) {
        throw new Error("No encrypted preview");
      }
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      for (let offset = 0; offset < length; offset += bytesPerChunk) {
        // oxlint-disable-next-line no-await-in-loop -- Check each part before requesting the next one.
        const { data } = await request(
          { op: "download", seq, part, index: offset / bytesPerChunk },
          z.strictObject({ data: chunkData })
        );
        const bytes = base64url.decode(data);
        if (bytes.length !== Math.min(bytesPerChunk, length - offset)) {
          throw new Error("Incomplete attachment");
        }
        chunks.push(new Uint8Array(bytes));
      }
      return new Blob(chunks, { type: "application/octet-stream" });
    },
  };
}
