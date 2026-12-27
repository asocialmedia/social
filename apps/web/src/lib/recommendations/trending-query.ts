export function trendingFeedQueryKey(userId?: string) {
  return ["trending-feed", "v7", userId ?? "guest"] as const;
}
