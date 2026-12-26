import { constants } from "node:fs";
import { open } from "node:fs/promises";

const valid = /^[a-zA-Z0-9_-]{32,128}$/u;

async function readMountedCredential(path: string) {
  // oxlint-disable-next-line no-bitwise -- Combine file flags to avoid blocking on misconfigured pipes.
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 32 || stat.size > 130) {
      return null;
    }
    const buffer = Buffer.alloc(131);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== stat.size) {
      return null;
    }
    return buffer.toString("utf-8", 0, bytesRead).replace(/\r?\n$/u, "");
  } finally {
    await handle.close();
  }
}

export async function relayCredential(inline?: string, path?: string) {
  if (inline !== undefined && path !== undefined) {
    return null;
  }
  try {
    const value =
      path === undefined ? inline : await readMountedCredential(path);
    return value && valid.test(value) ? value : null;
  } catch {
    return null;
  }
}
