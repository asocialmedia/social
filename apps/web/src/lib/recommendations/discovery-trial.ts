import { rankingAssignment, redis } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import { abortable } from "@asm/protocols/discovery";
import { z } from "zod";

import { diversify } from "./discovery-composition";

const study = "discovery-mmr-v2";
const approval = z.strictObject({
  study: z.literal(study),
  internal: z.literal(true),
  consent: z.literal(true),
  viewer: z.string().min(1),
  profileId: z.string().min(1),
  revision: z.number().int().nonnegative(),
  issuedAt: z.number().int(),
  expiresAt: z.number().int(),
  review: z.uuid(),
  gradedPairs: z.number().int().positive(),
  safetyPassed: z.literal(true),
  qualityPassed: z.literal(true),
  performancePassed: z.literal(true),
  attributionPassed: z.literal(true),
  shadowPassed: z.literal(true),
});

export function discoveryApprovalKey(viewer: string) {
  return `rec:approval:${study}:${viewer}`;
}

interface Reader {
  viewer: string;
  profileId: string;
  revision: number;
}

export function approvedDiscoveryReader(
  reader: Reader,
  value: string | null,
  now: number
) {
  if (!value || value.length > 1024) {
    return false;
  }
  try {
    const result = approval.safeParse(JSON.parse(value));
    return (
      result.success &&
      result.data.viewer === reader.viewer &&
      result.data.profileId === reader.profileId &&
      result.data.revision === reader.revision &&
      result.data.issuedAt <= now &&
      result.data.expiresAt > now &&
      result.data.expiresAt <= result.data.issuedAt + 86_400_000
    );
  } catch {
    return false;
  }
}

export function composeDiscoveryPage(items: ExternalPost[]) {
  if (
    items.length < 2 ||
    items.length > 50 ||
    new Set(items.map((post) => post.id)).size !== items.length
  ) {
    return items;
  }
  const rows = items.map((post) => ({
    post,
    source: post.source,
    actor: post.author.id,
    story: post.externalLink?.url || JSON.stringify([post.source, post.id]),
  }));
  return diversify(rows, 0.3).map((row) => row.post);
}

// Only an operator-selected reader can cause a grant read. Never cache consent.
export async function discoveryTrial(
  reader: Reader,
  items: ExternalPost[],
  signal: AbortSignal
) {
  if (
    process.env.ASM_DISCOVERY_V2 !== "internal" ||
    !reader.viewer ||
    !process.env.ASM_DISCOVERY_V2_READERS?.split(",").includes(reader.viewer) ||
    signal.aborted ||
    items.length < 2 ||
    items.length > 50
  ) {
    return;
  }
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(25)]);
  try {
    const grant = await abortable(
      redis.get(discoveryApprovalKey(reader.viewer)),
      deadline
    );
    if (
      deadline.aborted ||
      !approvedDiscoveryReader(reader, grant, Date.now())
    ) {
      return;
    }
    const assignment = rankingAssignment(`${study}:${reader.viewer}`, 50);
    const arm: "control" | "mmr" =
      assignment.variant === "control" ? "control" : "mmr";
    const order = arm === "control" ? items : composeDiscoveryPage(items);
    if (deadline.aborted || (arm === "mmr" && order === items)) {
      return;
    }
    return { items: order, arm } as const;
  } catch {
    // A missing approval or unavailable store keeps the serving order.
  }
}
