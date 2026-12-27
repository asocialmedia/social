import { createHash } from "node:crypto";

import type { ExternalPost } from "@asm/protocols/contracts";
import {
  abortable,
  mastodonInventoryFor,
  mastodonDiscoveryInstances,
  mastodonPostSchema,
  mastodonPostId,
} from "@asm/protocols/discovery";
import { z } from "zod";

import { concurrentPublicRead } from "./public-read";

interface InventoryStore {
  get: (key: string) => Promise<string | null>;
}
const inventoryRead = concurrentPublicRead<ExternalPost[], InventoryStore>();
const snapshot = z.array(mastodonPostSchema).max(24);

// Only the coordinator contacts Mastodon. No remote I/O, profile-specific
// upstream query or stale-on-error fallback in the reader's request.
export function readMastodonCandidates(
  store: InventoryStore,
  signal: AbortSignal
) {
  return inventoryRead(store, signal, (sharedSignal) =>
    loadInventory(store, sharedSignal)
  );
}
async function loadInventory(
  store: InventoryStore,
  signal: AbortSignal
): Promise<ExternalPost[]> {
  const batches = await Promise.all(
    mastodonDiscoveryInstances.map(async (instance) => {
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
              post.author.id.startsWith(`https://${instance}/`) &&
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

const references = z
  .array(z.object({ id: mastodonPostId, revision: z.string().max(64) }))
  .max(72);
type Reference = z.infer<typeof references>[number];
export function mastodonWindow(
  scope: readonly unknown[],
  store: {
    get: (key: string) => Promise<string | null>;
    set: (
      key: string,
      value: string,
      mode: "EX",
      ttl: number
    ) => Promise<unknown>;
  }
) {
  const hash = createHash("sha256").update(JSON.stringify(scope)).digest("hex");
  const key = (cursor: string) => `asm:mastodon:continuation:${hash}:${cursor}`;
  return {
    async read(
      cursor: string | undefined,
      signal: AbortSignal,
      prepared?: Reference[]
    ) {
      const [posts, prior] = await Promise.all([
        readMastodonCandidates(store, signal),
        cursor
          ? abortable(store.get(key(cursor)), AbortSignal.timeout(60)).catch(
              () => null
            )
          : null,
      ]);
      if (cursor && !prior) {
        return [];
      }
      try {
        const pending = prior ? references.parse(JSON.parse(prior)) : prepared;
        if (!pending) {
          return posts;
        }
        const current = new Map(posts.map((post) => [post.id, post]));
        return pending.flatMap((ref) => {
          const post = current.get(ref.id);
          return post && post.revision === ref.revision ? [post] : [];
        });
      } catch {
        return [];
      }
    },
    async save(cursor: string, posts: ExternalPost[], served: ExternalPost[]) {
      const ids = new Set(served.map((post) => post.id));
      const pending = posts
        .filter((post) => !ids.has(post.id))
        .map(({ id, revision }) => ({ id, revision }));
      await abortable(
        store.set(key(cursor), JSON.stringify(pending), "EX", 90),
        AbortSignal.timeout(60)
      ).catch(() => null);
    },
  };
}
