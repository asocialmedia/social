import { z } from "zod";

import type { LocalDevice } from "./native-enrollment";
import type { Client } from "./native-thread";

export const archiveRecipient = z
  .string()
  .trim()
  .min(62)
  .max(4096)
  .regex(/^age1[a-z0-9]+$/u);
export const archiveLocation = z.string().startsWith("content://");
const page = z.strictObject({
  lines: z
    .strictObject({
      format: z.literal("asm-private-text-export-v1"),
      sequence: z.int().positive(),
      sender: z.string().min(1).max(128),
      id: z.string().min(1).max(128),
      text: z.string().min(1).max(16_384),
    })
    .array()
    .min(1)
    .max(50),
  more: z.boolean(),
});
export function nativeArchive(
  client: Pick<Client, "mailbox"> & {
    open: (actor: string) => Promise<LocalDevice>;
  },
  actor: string,
  device: string,
  room: string
) {
  async function request(command: object) {
    const identity = await client.open(actor);
    if (identity.actor !== actor || identity.device !== device) {
      throw new Error("Device changed");
    }
    return client.mailbox(identity, room, command);
  }
  return {
    async recipient() {
      return archiveRecipient.parse(await request({ op: "recipient" }));
    },
    async view(uri: string, before?: number) {
      archiveLocation.parse(uri);
      return {
        ...page.parse(await request({ op: "viewArchive", uri, before })),
        uri,
      };
    },
  };
}
