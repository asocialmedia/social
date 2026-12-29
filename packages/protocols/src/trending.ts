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

type TrendObservation = Pick<ExternalPost, "upstreamCounts"> &
  Partial<Pick<ExternalPost, "source" | "createdAt" | "countersObservedAt">>;

export function hasEstablishedEngagement(post: TrendObservation): boolean {
  if (externalTrendingEngagement(post) >= MIN_BLUESKY_TRENDING_ENGAGEMENT) {
    return true;
  }
  // Local counters omit many remote reactions. Use the observation time so
  // the API and both clients evaluate the same evidence even with clock skew.
  if (
    post.source !== "mastodon" ||
    !post.createdAt ||
    !post.countersObservedAt
  ) {
    return false;
  }
  const age = post.countersObservedAt - Date.parse(post.createdAt);
  if (!(age >= -60_000 && age <= 72 * 3_600_000)) {
    return false;
  }
  const endorsements =
    boundedCount(post.upstreamCounts.likes) +
    boundedCount(post.upstreamCounts.reposts);
  return endorsements >= (age <= 24 * 3_600_000 ? 2 : 4);
}

// Require the pace to reach the established floor within the recent supply
// horizon. Re-evaluate the current age on cached reads so a stalled post
// cannot keep its early advantage. Replies are not endorsements.
export function isRisingTrend(post: TrendObservation, now: number): boolean {
  if (
    post.source !== "bluesky" ||
    !post.createdAt ||
    !post.countersObservedAt
  ) {
    return false;
  }
  const observed = post.countersObservedAt;
  const created = Date.parse(post.createdAt);
  const age = Math.max(now, observed) - created;
  const horizon = 6 * 3_600_000;
  if (
    !(observed >= created - 60_000 && observed <= now + 60_000) ||
    now - observed > 15 * 60_000 ||
    !(age >= 0 && age < horizon)
  ) {
    return false;
  }
  const counts = post.upstreamCounts;
  const support =
    boundedCount(counts.likes) +
    boundedCount(counts.reposts) +
    boundedCount(counts.quotes);
  return (
    support >=
    Math.max(3, Math.ceil((MIN_BLUESKY_TRENDING_ENGAGEMENT * age) / horizon))
  );
}

export function isExternalTrendingPost(post: TrendObservation): boolean {
  return hasEstablishedEngagement(post) || isRisingTrend(post, Date.now());
}

function boundedCount(value?: number) {
  return Number.isFinite(value)
    ? Math.min(2 ** 32 - 1, Math.max(0, Math.floor(value ?? 0)))
    : 0;
}

// Match the bounded, numeric-only TrendEvidence tuple accepted by the Rust scheduler.
export function externalTrendEvidence(
  counts: ExternalPost["upstreamCounts"],
  hours: number
) {
  return [
    Number.isFinite(hours) ? Math.min(93 * 24, Math.max(0, hours)) : 93 * 24,
    boundedCount(counts.likes),
    boundedCount(counts.reposts),
    boundedCount(counts.replies),
    boundedCount(counts.quotes),
  ] as const;
}

// Keep in sync with crates/ranking/src/external.rs. Cumulative counts can estimate
// pace but cannot measure acceleration. Cap replies so a controversy alone cannot win.
export function externalTrendingMomentum(
  counts: ExternalPost["upstreamCounts"],
  hours: number
) {
  const [age, likes, reposts, replies, quotes] = externalTrendEvidence(
    counts,
    hours
  );
  const endorsements = likes + 2 * reposts + 1.5 * quotes;
  const activity =
    endorsements + Math.min(0.5 * replies, 2 + 0.5 * endorsements);
  const confidence = activity / (activity + 10);
  const pace = (activity * confidence) / (1 + age / 2) ** 1.5;
  const strength = Math.log1p(pace) / (1 + age / 36) ** 0.6;
  return (12 * strength) / (strength + 4);
}

export function trendingStrength(engagement: number, hours: number) {
  return (
    Math.log1p(Math.max(0, engagement)) / (1 + Math.max(0, hours) / 6) ** 0.85
  );
}
