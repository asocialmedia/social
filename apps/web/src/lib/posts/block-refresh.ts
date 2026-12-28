import { discardWarmDiscovery } from "@asm/protocols/discovery";
import type { QueryClient } from "@tanstack/react-query";

const contentQueries = new Set([
  "post-feed",
  "post",
  "trending-feed",
  "explore-feed",
  "related-posts",
  "post-history",
  "responses",
  "comments",
  "comment-suggestions-users",
  "mentionedUsers",
  "gusts-feed",
  "explore-gusts-grid",
  "explore-top-gusts",
  "following-gust-preview",
  "gust-header-following-people",
  "bluesky-author-preview",
  "bluesky-discovery",
  "lemmy",
  "bluesky-following",
  "bluesky-hashtag",
  "bluesky-profile",
  "external-discussion",
  "external-follow",
  "external-follows",
  "external-library",
  "external-post",
  "external-responses",
  "community-feed",
  "community-members",
  "community-chat",
  "community-chat-inbox",
  "profile-external-activity",
  "profile-user-list",
  "user",
  "user-data",
  "userData",
  "browse-users",
  "follower-info",
  "follow-states",
  "trending-users",
  "suggested-users",
  "suggested-connections",
  "suggested-connections-sidebar",
  "discovery-suggestions",
  "search-suggestions",
  "notifications",
  "unread-notification-count",
]);

export function resetBlockedContent(client: QueryClient) {
  discardWarmDiscovery();
  return client.resetQueries({
    predicate: (query) => contentQueries.has(String(query.queryKey[0])),
  });
}
