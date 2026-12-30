import { authClient } from "@/features/auth/lib/auth-client";
import { submitRecommendationEvents } from "@/features/gusts/lib/gusts-api";
import { RecommendationQueue } from "@/features/gusts/lib/recommendation-tracker";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { registerViewerCache } from "@/lib/offline/logout";

import { feedbackStorage } from "./feedback-storage";
import { networkRequest } from "./network-api";
import { createObservationQueue } from "./observation-queue";

const learning = createObservationQueue((body) =>
  networkRequest("/api/network/events", {
    body: JSON.stringify(body),
    method: "POST",
  })
);

let current:
  | {
      viewer: string;
      sessionId: string;
      origin: string;
      queue: RecommendationQueue;
    }
  | undefined;

function clear() {
  current?.queue.close();
  current = undefined;
  void learning.setViewer("guest");
}

registerViewerCache(clear);

export function setFeedbackSession(viewer?: string, sessionId?: string) {
  if (!viewer || viewer === "guest" || !sessionId) {
    clear();
    return;
  }
  const origin = getApiBaseUrl();
  if (
    current?.viewer === viewer &&
    current.sessionId === sessionId &&
    current.origin === origin
  ) {
    return;
  }
  clear();
  const queue = new RecommendationQueue(
    async (events) => {
      const cookie = await authClient.getCookie();
      if (
        current?.viewer !== viewer ||
        current.sessionId !== sessionId ||
        current.origin !== origin
      ) {
        return;
      }
      await submitRecommendationEvents(events, {
        apiBase: origin,
        viewerId: viewer,
        cookie,
      });
    },
    undefined,
    feedbackStorage("native", origin, viewer, sessionId)
  );
  current = { viewer, sessionId, origin, queue };
  void learning.setViewer(
    viewer,
    feedbackStorage("signed", origin, viewer, sessionId)
  );
}
export const trackNetworkObservation = learning.track;
export function trackNativeObservation(
  viewer: string,
  ...args: Parameters<RecommendationQueue["push"]>
) {
  if (current?.viewer === viewer) {
    current.queue.push(...args);
  }
}
export async function flushNetworkObservations() {
  await Promise.all([learning.flush(), current?.queue.flush()]);
}
