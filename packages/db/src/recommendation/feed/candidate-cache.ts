import { createHash } from "node:crypto";

import { abortable } from "@asm/protocols/discovery";

import { cacheRedis } from "../../redis";

const pending = new Map<string, Promise<string[]>>();
type Source = "semantic" | "topics" | "collaborative";

// Only retrieval hints are shared. Hydration still checks current viewer policy.
export function candidateIds(
  source: Source,
  inputs: readonly unknown[],
  load: () => Promise<string[]>
) {
  const digest = createHash("sha256")
    .update(JSON.stringify(inputs))
    .digest("hex");
  const key = `rec:candidates:v1:${source}:${digest}`;
  const running = pending.get(key);
  if (running) {
    return running;
  }
  if (pending.size >= 256) {
    return load();
  }
  const result = readThrough(key, load).finally(() => pending.delete(key));
  pending.set(key, result);
  return result;
}

async function readThrough(key: string, load: () => Promise<string[]>) {
  try {
    const raw = await abortable(cacheRedis.get(key), AbortSignal.timeout(15));
    if (raw && raw.length <= 65_536) {
      const ids: unknown = JSON.parse(raw);
      if (
        Array.isArray(ids) &&
        ids.length <= 512 &&
        ids.every(
          (id: unknown) =>
            typeof id === "string" && id.length > 0 && id.length <= 128
        )
      ) {
        return ids as string[];
      }
    }
  } catch {
    return load();
  }
  const ids = await load();
  if (ids.length && ids.length <= 512) {
    void cacheRedis.set(key, JSON.stringify(ids), "EX", 30).catch(() => null);
  }
  return ids;
}
