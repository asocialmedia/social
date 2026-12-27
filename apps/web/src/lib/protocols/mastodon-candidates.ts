import type { ExternalPost } from "@asm/protocols/contracts";
import {
  abortable,
  mastodonInventoryFor,
  mastodonInstance,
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
  const batches = await Promise.all(
    mastodonInstance.options.map(async (instance) => {
      try {
        const raw = await abortable(
          store.get(mastodonInventoryFor(instance)),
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
              (post.reading?.instance ?? "mastodon.social") === instance &&
              post.author.id.startsWith(`https://${instance}/users/`) &&
              !post.asm &&
              post.countersObservedAt <= now + 5000 &&
              now - post.countersObservedAt < 90_000 &&
              !post.networkRecommendationToken
          );
      } catch {
        return [];
      }
    })
  );
  return batches.flat();
}
