import { createHash } from "node:crypto";

import {
  mastodonPeerKey,
  mastodonSubjectKey,
  readMastodonPeers,
  readMastodonSubjectPeers,
} from "@asm/protocols/contracts";
import type { ExternalPost } from "@asm/protocols/contracts";
import {
  abortable,
  mastodonInventoryFor,
  readMastodonInventory,
  mastodonDiscoveryInstances,
  mastodonOriginLimit,
  mastodonPostSchema,
  mastodonPostId,
} from "@asm/protocols/discovery";
import { metrics } from "@opentelemetry/api";
import { z } from "zod";

import { concurrentPublicRead } from "./public-read";

type InventoryStore = Parameters<typeof readMastodonInventory>[0] & {
  get?: (key: string) => Promise<string | null>;
};
const inventoryRead = concurrentPublicRead<ExternalPost[], InventoryStore>();
const inventoryDeadline = 200;
const snapshot = z.array(z.unknown()).max(mastodonOriginLimit);
const inventory = metrics
  .getMeter("asm-web")
  .createCounter("asm.feed.mastodon.inventory");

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
  const readOrigin = async (instance: string, peer = false) => {
    const label = peer ? "peer" : instance;
    const deadline = AbortSignal.timeout(inventoryDeadline);
    try {
      const raw = await abortable(
        readMastodonInventory(store, mastodonInventoryFor(instance)),
        AbortSignal.any([signal, deadline])
      );
      if (!raw || raw.length > 512_000) {
        inventory.add(1, {
          instance: label,
          outcome: raw ? "oversized" : "absent",
        });
        return [];
      }
      const now = Date.now();
      const rows = snapshot.parse(JSON.parse(raw));
      const accepted: ExternalPost[] = [];
      for (const row of rows) {
        const parsed = mastodonPostSchema.safeParse(row);
        if (!parsed.success) {
          inventory.add(1, { instance: label, outcome: "invalid_row" });
          continue;
        }
        const post = parsed.data;
        if (
          (post.reading?.instance ?? "mastodon.social") !== instance ||
          !post.author.id.startsWith(`https://${instance}/`) ||
          post.asm ||
          post.networkRecommendationToken !== undefined
        ) {
          inventory.add(1, { instance: label, outcome: "wrong_scope" });
          continue;
        }
        if (
          post.countersObservedAt > now + 5000 ||
          now - post.countersObservedAt >= 90_000
        ) {
          inventory.add(1, { instance: label, outcome: "stale" });
          continue;
        }
        accepted.push(post);
      }
      inventory.add(accepted.length, { instance: label, outcome: "accepted" });
      return accepted;
    } catch (error) {
      let outcome = "read_error";
      if (deadline.aborted) {
        outcome = "timeout";
      } else if (error instanceof SyntaxError || error instanceof z.ZodError) {
        outcome = "invalid_snapshot";
      }
      inventory.add(1, { instance: label, outcome });
      return [];
    }
  };
  const extra = async () => {
    if (process.env.ASM_MASTODON_PEERS === "0" || !store.get) {
      return [];
    }
    const readList = (key: string) =>
      abortable(
        store.get?.(key) ?? Promise.resolve(null),
        AbortSignal.any([signal, AbortSignal.timeout(50)])
      ).catch(() => null);
    const [broad, exact] = await Promise.all([
      readList(mastodonPeerKey),
      readList(mastodonSubjectKey),
    ]);
    const names = new Set([
      ...readMastodonPeers(broad),
      ...readMastodonSubjectPeers(exact),
    ]);
    return Promise.all([...names].map((origin) => readOrigin(origin, true)));
  };
  const [seeds, peers] = await Promise.all([
    Promise.all(mastodonDiscoveryInstances.map((origin) => readOrigin(origin))),
    extra(),
  ]);
  // Preserve cursor bounds without letting a busy seed erase a smaller origin.
  const groups = [...seeds, ...peers];
  const limit = mastodonDiscoveryInstances.length * mastodonOriginLimit;
  if (groups.reduce((total, rows) => total + rows.length, 0) <= limit) {
    return groups.flat();
  }
  const selected: ExternalPost[] = [];
  for (let index = 0; index < mastodonOriginLimit; index += 1) {
    for (const rows of groups) {
      const row = rows[index];
      if (row) {
        selected.push(row);
        if (selected.length === limit) {
          return selected;
        }
      }
    }
  }
  return selected;
}

const references = z
  .array(
    z.object({
      id: mastodonPostId,
      revision: z.iso.datetime({ offset: true }).max(64),
    })
  )
  .max(mastodonOriginLimit * mastodonDiscoveryInstances.length);
type Reference = z.infer<typeof references>[number];
export function mastodonWindow(
  scope: readonly unknown[],
  store: InventoryStore & {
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
  const key = (cursor: string) =>
    cursor.includes(".")
      ? `asm:mastodon:continuation:v2:${hash}:${cursor}`
      : `asm:mastodon:continuation:${hash}:${cursor}`;
  return {
    primaryKey(cursor: string, clips: boolean) {
      return `asm:latest:overflow:v1:${hash}:${Number(clips)}:${cursor}`;
    },
    async read(
      cursor: string | undefined,
      signal: AbortSignal,
      prepared?: Reference[]
    ) {
      const [posts, prior] = await Promise.all([
        readMastodonCandidates(store, signal),
        cursor
          ? abortable(
              store.get(key(cursor)),
              AbortSignal.timeout(inventoryDeadline)
            ).catch(() => null)
          : null,
      ]);
      if (cursor && !prior) {
        return [];
      }
      try {
        const stored = prior ? JSON.parse(prior) : prepared;
        const pending =
          stored === undefined ? undefined : references.parse(stored);
        if (!pending) {
          return posts;
        }
        const current = new Map(posts.map((post) => [post.id, post]));
        const matched = pending.flatMap((ref) => {
          const post = current.get(ref.id);
          current.delete(ref.id);
          return post && post.revision === ref.revision ? [post] : [];
        });
        // A new origin snapshot can arrive before the prepared head expires.
        // Only a head can admit new IDs. Continuations must stay within the saved window.
        return cursor ? matched : [...matched, ...current.values()];
      } catch {
        inventory.add(1, { outcome: "invalid_references" });
        return [];
      }
    },
    async save(cursor: string, posts: ExternalPost[], served: ExternalPost[]) {
      const ids = new Set(served.map((post) => post.id));
      const pending = posts
        .filter((post) => !ids.has(post.id))
        .map(({ id, revision }) => ({ id, revision }));
      // The prepared primary cursor can be shared by two tabs with different snapshots.
      const issued = `${cursor}.${crypto.randomUUID()}`;
      if (!pending.length) {
        return issued;
      }
      await abortable(
        store.set(key(issued), JSON.stringify(pending), "EX", 90),
        AbortSignal.timeout(inventoryDeadline)
      ).catch(() => null);
      return issued;
    },
  };
}
