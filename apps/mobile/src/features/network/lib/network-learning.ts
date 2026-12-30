import { networkRequest } from "./network-api";
import { createObservationQueue } from "./observation-queue";

const learning = createObservationQueue((body) =>
  networkRequest("/api/network/events", {
    body: JSON.stringify(body),
    method: "POST",
  })
);

export const setNetworkLearningViewer = learning.setViewer;
export const trackNetworkObservation = learning.track;
export const flushNetworkObservations = learning.flush;
