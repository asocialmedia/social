import type { ExternalPost } from "@asm/protocols/contracts";
import {
  abortable,
  mastodonInventoryKey,
  mastodonPostSchema,
} from "@asm/protocols/discovery";
import { z } from "zod";

const snapshot = z.array(mastodonPostSchema).max(24);

// Only the coordinator contacts Mastodon. No remote I/O, profile-specific
// upstream query or stale-on-error fallback in the reader's request.
export async function readMastodonCandidates(
  store: { get: (key: string) => Promise<string | null> },
  signal: AbortSignal
): Promise<ExternalPost[]> {
  try {
    const raw = await abortable(
      store.get(mastodonInventoryKey),
      AbortSignal.any([signal, AbortSignal.timeout(60)])
    );
    if (!raw || raw.length > 512_000) {
      return [];
    }
    const now = Date.now();
    return snapshot
      .parse(JSON.parse(raw))
      .filter(
        (post) =>
          post.countersObservedAt <= now + 5000 &&
          now - post.countersObservedAt < 90_000 &&
          !post.networkRecommendationToken
      );
  } catch {
    return [];
  }
}
