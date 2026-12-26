import type { ExternalPost } from "./contracts";

export const MIN_BLUESKY_TRENDING_ENGAGEMENT = 10;

export function externalTrendingEngagement(
  post: Pick<ExternalPost, "upstreamCounts">
): number {
  const counts = post.upstreamCounts;
  return [counts.likes, counts.replies, counts.reposts, counts.quotes].reduce(
    (total, count) =>
      total + (Number.isFinite(count) ? Math.max(0, count ?? 0) : 0),
    0
  );
}

export function isExternalTrendingPost(
  post: Pick<ExternalPost, "upstreamCounts">
): boolean {
  return externalTrendingEngagement(post) >= MIN_BLUESKY_TRENDING_ENGAGEMENT;
}

// Give a fast-rising story a chance against a day of accumulated reactions.
// Both retrieval and final reranking use the same age curve.
export function trendingStrength(engagement: number, hours: number) {
  return (
    Math.log1p(Math.max(0, engagement)) / (1 + Math.max(0, hours) / 6) ** 0.85
  );
}
