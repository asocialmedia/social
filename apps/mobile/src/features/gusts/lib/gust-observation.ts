import { EngagementSession } from "@asm/media";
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

export interface GustEngagement {
  viewerId: string | null;
  postId: string;
  token?: string;
  requestId?: string;
  session: EngagementSession;
}

export function bindGustEngagement(
  prior: GustEngagement | undefined,
  viewerId: string | null,
  post: Parameters<typeof reportGustObservation>[1],
  emit?: (event: EngagementEvent) => void
): GustEngagement {
  const token = post.networkRecommendationToken;
  const requestId = post.recommendation?.requestId;
  const samePost = prior?.postId === post.id && prior.viewerId === viewerId;
  if (samePost && prior.token === token && prior.requestId === requestId) {
    return prior;
  }
  // Flush to the original callback. A receipt refresh is not a swipe away.
  prior?.session.stop(prior.viewerId === viewerId && prior.postId !== post.id);
  return {
    viewerId,
    postId: post.id,
    token,
    requestId,
    session: new EngagementSession((event) => emit?.(event), post.id),
  };
}
