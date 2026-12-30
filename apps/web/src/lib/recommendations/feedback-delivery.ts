import type { EngagementEventType } from "@asm/media";

export interface FeedbackEvent {
  eventType:
    | EngagementEventType
    | "NOT_INTERESTED"
    | "DOWNVOTE"
    | "REMOVE_DOWNVOTE"
    | "REMOVE_NOT_INTERESTED"
    | "VOTE"
    | "BOOKMARK"
    | "COMMENT";
  postId: string;
  eventId: string;
  networkToken?: string;
  networkSource?: string;
  requestId?: string;
  durationMs?: number;
}

const networkOnly = new Set([
  "DOWNVOTE",
  "REMOVE_DOWNVOTE",
  "REMOVE_NOT_INTERESTED",
  "VOTE",
  "BOOKMARK",
  "COMMENT",
]);
const batchSize = 50;
const lifetime = 15 * 60_000;

interface Observation {
  event: FeedbackEvent;
  at: number;
}

type Send = (path: string, options: RequestInit) => Promise<Response>;

// An ASM card may have a signed learning receipt as well as a native event.
// Acknowledgements cover only the endpoint that returned them.
export function createFeedbackDelivery(
  send: Send,
  allowed: (event: FeedbackEvent) => boolean,
  learned: () => void
) {
  let viewer: string | undefined;
  let generation = 0;
  let native: Observation[] = [];
  let network: Observation[] = [];
  let sending = false;
  let consecutiveFailures = 0;
  function setViewer(next: string | undefined) {
    if (viewer === next) {
      return;
    }
    consecutiveFailures = 0;
    viewer = next;
    generation += 1;
    native = [];
    network = [];
  }
  const fresh = ({ event, at }: Observation) =>
    allowed(event) && Date.now() - at < lifetime;
  const prune = () => {
    native = native.filter(fresh);
    network = network.filter(fresh);
  };
  async function deliver(
    path: string,
    items: Observation[],
    owner: string,
    epoch: number
  ) {
    if (!items.length) {
      return [];
    }
    const body = JSON.stringify({
      viewerId: owner,
      events: items.map(
        ({ event: { networkToken, networkSource, ...event } }) =>
          path === "/api/network/events"
            ? {
                networkToken,
                eventType: event.eventType,
                durationMs: event.durationMs,
              }
            : event
      ),
    });
    let response: Response;
    try {
      response = await send(path, {
        body,
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        // Signed receipts can exceed the browser's keepalive body budget.
        keepalive: new TextEncoder().encode(body).byteLength <= 32 * 1024,
        method: "POST",
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      return items;
    }
    if (response.ok) {
      if (path === "/api/network/events") {
        const result = await response.json().catch(() => null);
        if (epoch === generation && result?.accepted > 0) {
          learned();
        }
      }
      return [];
    }
    return response.status >= 500 || [408, 429].includes(response.status)
      ? items
      : [];
  }
  return {
    prune,
    setViewer,
    retryDelay: () => 2000 * 2 ** Math.min(consecutiveFailures, 5),
    size: () => Math.max(native.length, network.length),
    push(owner: string, event: FeedbackEvent) {
      if (!owner || owner !== viewer || !allowed(event)) {
        return;
      }
      const item = { event, at: Date.now() };
      if (
        (!event.networkSource || event.networkSource === "asm") &&
        !networkOnly.has(event.eventType)
      ) {
        native.push(item);
        if (native.length > 500) {
          native.shift();
        }
      }
      if (event.networkToken) {
        network.push(item);
        if (network.length > 500) {
          network.shift();
        }
      }
    },
    async flush() {
      if (sending || !viewer) {
        return;
      }
      prune();
      sending = true;
      const epoch = generation;
      try {
        const [retryNative, retryNetwork] = await Promise.all([
          deliver(
            "/api/recommendations/events",
            native.splice(0, batchSize),
            viewer,
            epoch
          ),
          deliver(
            "/api/network/events",
            network.splice(0, batchSize),
            viewer,
            epoch
          ),
        ]);
        if (epoch === generation) {
          consecutiveFailures =
            retryNative.length || retryNetwork.length
              ? consecutiveFailures + 1
              : 0;
          native = [...retryNative, ...native].slice(-500);
          network = [...retryNetwork, ...network].slice(-500);
          prune();
        }
      } finally {
        sending = false;
      }
    },
  };
}
