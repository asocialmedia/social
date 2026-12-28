import { orderedCopy } from "@/lib/format/ordered-copy";

export function recentCommunityVisits<T extends { visitedAt: number }>(
  visits: readonly T[]
) {
  return orderedCopy(visits, (a, b) => b.visitedAt - a.visitedAt).slice(0, 6);
}
