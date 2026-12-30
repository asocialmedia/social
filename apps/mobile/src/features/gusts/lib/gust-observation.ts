import type { EngagementEvent } from "@asm/media";

import type { FeedPost } from "@/features/feed/lib/feed-types";
import type {
  trackNativeObservation,
  trackNetworkObservation,
} from "@/features/network/lib/network-learning";

export function reportGustObservation(
  viewerId: string | null,
  post: Pick<
    FeedPost,
    "id" | "external" | "recommendation" | "networkRecommendationToken"
  >,
  event: EngagementEvent,
  native: typeof trackNativeObservation,
  signed: typeof trackNetworkObservation
) {
  if (!viewerId || viewerId === "guest") {
    return;
  }
  // Native receipts identify the decision. Only mirror impressions, which
  // the signed endpoint measures without adding a second learning signal.
  if (
    post.external ||
    (event.eventType === "IMPRESSION" && post.networkRecommendationToken)
  ) {
    signed(viewerId, post, event.eventType, event.durationMs);
  }
  if (post.external) {
    return;
  }
  native(
    viewerId,
    event.eventType,
    post.id,
    event.durationMs,
    undefined,
    post.recommendation?.requestId
  );
}
