import { createHash } from "node:crypto";

import { cacheRedis } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import { abortable } from "@asm/protocols/discovery";
import type { BlueskyLabels } from "@asm/protocols/discovery";
import { after } from "next/server";

import { getWebLogger } from "@/lib/otel";
import {
  cachedDiscoveryHead,
  saveDiscoveryHead,
} from "@/lib/protocols/discovery-cache";

export interface GraphPolicy {
  includeExplicit: boolean;
  labels?: BlueskyLabels;
  revision: string;
}

interface Slice {
  items: ExternalPost[];
  partial: boolean;
}

// Current graph membership is checked before every lookup. Shared inventory
// supplies a cold start while remote author checks run after the response.
export async function graphWindow(options: {
  source: "amplifications" | "following";
  viewerId: string;
  membership: readonly unknown[];
  policy: GraphPolicy;
  signal: AbortSignal;
  eligible: (post: ExternalPost) => boolean;
  load: (signal: AbortSignal) => Promise<Slice>;
  local?: () => Promise<ExternalPost[]>;
}) {
  const {
    source,
    membership,
    policy,
    viewerId,
    signal,
    eligible,
    load,
    local,
  } = options;
  const key = `asm:web:graph:v1:${createHash("sha256")
    .update(JSON.stringify([source, viewerId, policy, membership]))
    .digest("hex")}`;
  const saved = await abortable(
    cachedDiscoveryHead(key, policy.includeExplicit),
    signal
  );
  const age = saved ? Date.now() - saved.at : Infinity;
  if (!saved || age >= (saved.page.partial ? 18_000 : 30_000)) {
    after(async () => {
      const started = Date.now();
      try {
        const deadline = AbortSignal.timeout(15_000);
        const acquired = await abortable(
          cacheRedis.set(`${key}:refresh`, "1", "EX", 18, "NX"),
          deadline
        );
        if (!acquired) {
          return;
        }
        const fresh = await abortable(load(deadline), deadline);
        const items = fresh.items.filter(eligible);
        if (fresh.partial && !items.length) {
          return;
        }
        await saveDiscoveryHead(
          key,
          { cursor: null, items, partial: fresh.partial },
          started,
          {
            ttl: 60,
            saveEmpty: true,
          }
        );
        getWebLogger()?.info(
          {
            event: "feed.graph.refreshed",
            source,
            items: items.length,
            partial: Number(fresh.partial),
            durationMs: Date.now() - started,
          },
          "Graph candidates refreshed"
        );
      } catch (error) {
        getWebLogger()?.warn(
          {
            event: "feed.graph.deferred",
            source,
            reason: error instanceof Error ? error.name : "unavailable",
            durationMs: Date.now() - started,
          },
          "Graph candidate refresh deferred"
        );
      }
    });
  }
  if (saved && age >= 0 && age < 60_000) {
    return {
      items: saved.page.items.filter(eligible),
      partial: saved.page.partial,
    };
  }
  const items = local ? await abortable(local(), signal).catch(() => []) : [];
  return { items: items.filter(eligible), partial: true };
}
