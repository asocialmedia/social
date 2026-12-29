import {
  mastodonPeerKey,
  mastodonPeerLimit,
  readMastodonPeers,
} from "@asm/protocols/contracts";
import {
  mastodonDiscoveryInstances,
  mastodonInstance,
} from "@asm/protocols/discovery";
import type Redis from "ioredis";
import { z } from "zod";

import { acceptedReference } from "./mastodon-status";

const report = z
  .array(z.tuple([mastodonInstance, z.number().int().min(1).max(40)]))
  .max(40);
const seed = (origin: string) =>
  mastodonDiscoveryInstances.some((host) => host === origin);

// Use public trend references only as nominations. Discard all remote bodies,
// author identities, status IDs and links before sharing evidence between replicas.
export function nominations(issuer: string, rows: unknown[]) {
  const groups = new Map<string, Set<string>>();
  if (!seed(issuer)) {
    return [];
  }
  for (const row of rows.slice(0, 40)) {
    const ref = acceptedReference(row, issuer);
    if (!ref || seed(ref.origin)) {
      continue;
    }
    const authors = groups.get(ref.origin) ?? new Set<string>();
    groups.set(ref.origin, authors.add(ref.actor));
  }
  return [...groups].map(
    ([origin, authors]) => [origin, authors.size] as const
  );
}

export function selectPeers(reports: ReadonlyMap<string, string | null>) {
  const evidence = new Map<string, { seeds: number; authors: number }>();
  for (const [issuer, raw] of reports) {
    if (!seed(issuer) || !raw || raw.length > 12_000) {
      continue;
    }
    try {
      const entries = new Map(report.parse(JSON.parse(raw)));
      for (const [origin, count] of entries) {
        if (seed(origin)) {
          continue;
        }
        const group = evidence.get(origin) ?? { seeds: 0, authors: 0 };
        group.seeds += 1;
        group.authors = Math.max(group.authors, count);
        evidence.set(origin, group);
      }
    } catch {
      continue;
    }
  }
  return [...evidence]
    .filter(([, group]) => group.seeds >= 2 && group.authors >= 2)
    .toSorted(
      (a, b) =>
        b[1].seeds - a[1].seeds ||
        b[1].authors - a[1].authors ||
        a[0].localeCompare(b[0])
    )
    .slice(0, mastodonPeerLimit)
    .map(([host]) => host);
}

const key = (issuer: string) => `${mastodonPeerKey}:votes:${issuer}`;
export function createPeerDirectory(redis: Pick<Redis, "get" | "set">) {
  return {
    async observe(issuer: string, rows: unknown[]) {
      if (seed(issuer)) {
        await redis.set(
          key(issuer),
          JSON.stringify(nominations(issuer, rows)),
          "EX",
          150
        );
      }
    },
    async refresh() {
      // One roster shared by all coordinators. The lease bounds turnover under load.
      if (
        (await redis.set(`${mastodonPeerKey}:lease`, "1", "EX", 50, "NX")) ===
        "OK"
      ) {
        const reports = await Promise.all(
          mastodonDiscoveryInstances.map(
            async (issuer) => [issuer, await redis.get(key(issuer))] as const
          )
        );
        const peers = selectPeers(new Map(reports));
        await redis.set(mastodonPeerKey, JSON.stringify(peers), "EX", 130);
        return peers;
      }
      return readMastodonPeers(await redis.get(mastodonPeerKey));
    },
  };
}
