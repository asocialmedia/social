import { redis } from "@asm/db";
import { abortable } from "@asm/protocols/discovery";

import { captionCatalog } from "./caption-evidence";
import type { CaptionCatalog } from "./caption-evidence";
import { currentPosts } from "./current-inventory";

export const captionKey = "asm:discovery:caption-evidence:v1";
const lifetime = 105_000;

export function parseCatalog(raw: string | null, now: number) {
  if (!raw || raw.length > 900_000) {
    return null;
  }
  try {
    const result = captionCatalog.safeParse(JSON.parse(raw));
    if (
      result.success &&
      now >= result.data.at - 5000 &&
      now - result.data.at < lifetime
    ) {
      return result.data;
    }
  } catch {
    return null;
  }
  return null;
}

let local: CaptionCatalog | null = null;
let recheckAt = 0;
let loading: Promise<CaptionCatalog | null> | undefined;

async function load() {
  try {
    const raw = await abortable(redis.get(captionKey), AbortSignal.timeout(60));
    local = parseCatalog(raw, Date.now());
    recheckAt = Date.now() + (local ? 10_000 : 2000);
  } catch {
    recheckAt = Date.now() + 2000;
  } finally {
    loading = undefined;
  }
  return local && Date.now() - local.at < lifetime ? local : null;
}

export function readCaptionCatalog() {
  if (process.env.ASM_SEMANTIC_READS === "0") {
    return null;
  }
  if (Date.now() < recheckAt) {
    return local && Date.now() - local.at < lifetime ? local : null;
  }
  loading ??= load();
  return loading;
}

export async function restoreCaptions(
  candidates: CaptionCatalog["rows"],
  explicit: boolean,
  signal: AbortSignal
) {
  if (!candidates.length) {
    return [];
  }
  const revisions = new Map(
    candidates.map(({ id, revision }) => [id, revision])
  );
  const current = await abortable(
    currentPosts([...revisions.keys()], explicit),
    signal
  );
  return current.filter(
    (post) =>
      post.source === "bluesky" &&
      !post.replyTo &&
      post.revision === revisions.get(post.id)
  );
}
