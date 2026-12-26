import { z } from "zod";

import { success } from "./native-enrollment";

const chunkSize = 512 * 1024;
const chunkData = z
  .string()
  .min(1)
  .max(699_051)
  .regex(/^[a-zA-Z0-9_-]+$/u);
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
export const attachmentInfo = z.strictObject({
  name: z.string().min(1).max(255),
  descriptor: z.string().min(1).max(4096),
  sizes: encryptedSizes,
});
type Command = (input: object) => Promise<unknown>;
export interface PrivateFile {
  name: string;
  uri: string;
}

export function nativeFiles(transfer: Command, request: Command) {
  const remove = (handle: string) => transfer({ op: "remove", handle });
  return {
    async upload(id: string, file: PrivateFile) {
      const name = attachmentInfo.shape.name.parse(file.name);
      const { handle, descriptor, sizes } = attachmentInfo
        .omit({ name: true })
        .extend({ handle: z.uuid() })
        .parse(await transfer({ op: "prepare", uri: file.uri }));
      try {
        for (const part of ["file", "thumbnail"] as const) {
          for (let index = 0; index * chunkSize < sizes[part]; index += 1) {
            const data = chunkData.parse(
              // oxlint-disable-next-line no-await-in-loop -- Keep the signed transfer bounded to one chunk.
              await transfer({ op: "read", handle, part, index })
            );
            success.parse(
              // oxlint-disable-next-line no-await-in-loop -- Only issue the next chunk after acceptance.
              await request({ op: "upload", chunk: { id, part, index, data } })
            );
          }
        }
        return { descriptor, sizes, name };
      } finally {
        await remove(handle);
      }
    },
    async download(
      seq: number,
      info: z.infer<typeof attachmentInfo>,
      part: "file" | "thumbnail",
      directory: string
    ) {
      const { name, descriptor, sizes } = attachmentInfo.parse(info);
      const length = sizes[part];
      if (!length) {
        throw new Error("Missing encrypted file");
      }
      const handle = z.uuid().parse(await transfer({ op: "create" }));
      try {
        for (let index = 0; index * chunkSize < length; index += 1) {
          const { data } = z
            .strictObject({ data: chunkData })
            // oxlint-disable-next-line no-await-in-loop -- Read one chunk at a time.
            .parse(await request({ op: "download", seq, part, index }));
          z.literal(true).parse(
            // oxlint-disable-next-line no-await-in-loop -- The native cache only accepts contiguous chunks.
            await transfer({ op: "append", handle, index, length, data })
          );
        }
        z.literal(true).parse(
          await transfer({
            op: "save",
            handle,
            part,
            directory,
            name: part === "file" ? name : "preview.jpg",
            descriptor,
          })
        );
      } finally {
        await remove(handle);
      }
    },
  };
}
