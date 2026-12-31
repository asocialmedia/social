import type { EngagementEventType } from "@asm/media";
import { z } from "zod";

import type { BrowserJournal } from "./feedback-journal";

const receipt = z.object({
  accepted: z.number().int().nonnegative(),
  outcomes: z
    .array(z.enum(["accepted", "retry", "ignored", "unchanged"]))
    .max(50)
    .optional(),
});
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
  let storage: BrowserJournal | undefined;
  let loading: Promise<void> | undefined;
  let activeNative: Observation[] = [];
  let activeNetwork: Observation[] = [];
  const fresh = ({ event, at }: Observation) =>
    allowed(event) && at <= Date.now() && Date.now() - at < lifetime;
  function checkpoint() {
    if (!loading) {
      storage?.save({
        native: [...activeNative, ...native],
        network: [...activeNetwork, ...network],
      });
    }
  }
  function prune() {
    native = native.filter(fresh);
    network = network.filter(fresh);
    activeNative = activeNative.filter(fresh);
    activeNetwork = activeNetwork.filter(fresh);
    checkpoint();
  }
  const restore = (items: Observation[]) =>
    items
      .filter(fresh)
      .toSorted((a, b) => a.at - b.at)
      .slice(-500);
  function setViewer(next: string | undefined, journal?: BrowserJournal) {
    if (viewer === next && storage === journal) {
      return loading;
    }
    void storage?.close(true);
    storage = journal;
    consecutiveFailures = 0;
    viewer = next;
    generation += 1;
    sending = false;
    activeNative = [];
    activeNetwork = [];
    native = [];
    network = [];
    loading = undefined;
    if (next && journal) {
      const epoch = generation;
      loading = journal.read().then((rows) => {
        if (epoch !== generation) {
          return;
        }
        loading = undefined;
        native = restore([...rows.native, ...native]);
        network = restore([...rows.network, ...network]);
        return checkpoint();
      });
    }
    return loading;
  }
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
      ...(path === "/api/network/events" ? { receiptVersion: 1 } : {}),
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
      const parsed = receipt.safeParse(await response.json().catch(() => null));
      if (!parsed.success || parsed.data.accepted > items.length) {
        return items;
      }
      const { accepted, outcomes } = parsed.data;
      if (
        outcomes &&
        (outcomes.length !== items.length ||
          outcomes.filter((value) => value === "accepted").length !== accepted)
      ) {
        return items;
      }
      if (
        path === "/api/network/events" &&
        epoch === generation &&
        accepted > 0
      ) {
        learned();
      }
      // A legacy server resolves every row before returning its aggregate.
      return outcomes
        ? items.filter((_, index) => outcomes[index] === "retry")
        : [];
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
      checkpoint();
    },
    async flush() {
      const start = generation;
      if (loading) {
        await loading;
      }
      if (start !== generation || sending || !viewer) {
        return;
      }
      prune();
      sending = true;
      const epoch = generation;
      activeNative = native.splice(0, batchSize);
      activeNetwork = network.splice(0, batchSize);
      try {
        const [retryNative, retryNetwork] = await Promise.all([
          deliver("/api/recommendations/events", activeNative, viewer, epoch),
          deliver("/api/network/events", activeNetwork, viewer, epoch),
        ]);
        if (epoch === generation) {
          consecutiveFailures =
            retryNative.length || retryNetwork.length
              ? consecutiveFailures + 1
              : 0;
          native = [
            ...retryNative.filter((row) => activeNative.includes(row)),
            ...native,
          ].slice(-500);
          network = [
            ...retryNetwork.filter((row) => activeNetwork.includes(row)),
            ...network,
          ].slice(-500);
          activeNative = [];
          activeNetwork = [];
          prune();
        }
      } finally {
        if (epoch === generation) {
          sending = false;
        }
      }
    },
  };
}
