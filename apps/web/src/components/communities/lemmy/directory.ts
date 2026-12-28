import type { LemmyCommunity } from "@asm/protocols/contracts";

export const communitySources = ["All", "ASM", "Lemmy"] as const;
export type CommunitySource = (typeof communitySources)[number];

// Preserve both source orders. Only ASM rows can have membership or Aura.
export function communityRows<T>(
  native: T[],
  lemmy: LemmyCommunity[],
  moreNative = false
) {
  // Hold the remaining federated rows until the next native page arrives.
  // Otherwise a next page splices new cards above the reader’s scroll position.
  const length =
    moreNative && native.length
      ? native.length
      : Math.max(native.length, lemmy.length);
  const rows: (
    | { source: "ASM"; community: T }
    | { source: "Lemmy"; community: LemmyCommunity }
  )[] = [];
  for (let i = 0; i < length; i += 1) {
    const local = native[i];
    const external = lemmy[i];
    if (local) {
      rows.push({ source: "ASM", community: local });
    }
    if (external) {
      rows.push({ source: "Lemmy", community: external });
    }
  }
  return rows;
}
