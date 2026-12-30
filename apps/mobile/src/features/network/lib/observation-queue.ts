import { z } from "zod";

import type { FeedbackJournal } from "./feedback-journal";

interface NetworkObservation {
  networkToken: string;
  eventType: string;
  durationMs?: number;
}
export type ObservationSender = (body: {
  events: NetworkObservation[];
  viewerId: string;
  receiptVersion: 1;
}) => Promise<unknown>;
interface Clock {
  now: () => number;
  schedule: (run: () => void, delay: number) => () => void;
}
const system: Clock = {
  now: () => Date.now(),
  schedule: (run, delay) => {
    const timer = setTimeout(run, delay);
    return () => clearTimeout(timer);
  },
};
const capacity = 50;
const lifetime = 15 * 60_000;
const receipt = z.object({
  accepted: z.number().int().nonnegative(),
  outcomes: z
    .array(z.enum(["accepted", "ignored", "unchanged", "retry"]))
    .max(capacity)
    .optional(),
});
interface Pending {
  at: number;
  observation: NetworkObservation;
}

function unresolved(value: unknown, batch: Pending[]) {
  const parsed = receipt.safeParse(value);
  if (!parsed.success || parsed.data.accepted > batch.length) {
    return batch;
  }
  const { outcomes, accepted } = parsed.data;
  // Legacy servers resolve the full batch before returning their aggregate.
  if (!outcomes) {
    return [];
  }
  if (
    outcomes.length !== batch.length ||
    outcomes.filter((outcome) => outcome === "accepted").length !== accepted
  ) {
    return batch;
  }
  return batch.filter((_, index) => outcomes[index] === "retry");
}

export function createObservationQueue(
  send: ObservationSender,
  clock: Clock = system
) {
  let viewer = "guest";
  let generation = 0;
  let pending: Pending[] = [];
  let cancel: (() => void) | undefined;
  let sending = false;
  let loading: Promise<void> | undefined;
  let active: Pending[] = [];
  let storage: FeedbackJournal | undefined;
  function checkpoint() {
    if (!loading) {
      storage?.save([...active, ...pending], resumeAt);
    }
  }
  let failures = 0;
  let resumeAt = 0;
  function stopTimer() {
    cancel?.();
    cancel = undefined;
  }
  function setViewer(next: string, journal?: FeedbackJournal) {
    if (viewer === next && storage === journal) {
      return loading;
    }
    storage?.clear();
    storage = journal;
    active = [];
    loading = undefined;
    generation += 1;
    viewer = next;
    stopTimer();
    pending = [];
    sending = false;
    failures = 0;
    resumeAt = 0;
    if (journal && viewer !== "guest") {
      const epoch = generation;
      loading = journal.read().then((saved) => {
        if (generation !== epoch) {
          return;
        }
        loading = undefined;
        const restored =
          saved?.rows.flatMap((row) => ("observation" in row ? [row] : [])) ??
          [];
        pending = [...restored, ...pending].slice(-2 * capacity);
        prune();
        if (pending.length && saved && saved.resumeAt > clock.now()) {
          resumeAt = Math.min(clock.now() + lifetime, saved.resumeAt);
          failures = 1;
        }
        checkpoint();
        return schedule();
      });
    }
    return loading;
  }
  function prune() {
    const now = clock.now();
    pending = pending.filter(({ at }) => at <= now && now - at < lifetime);
  }
  function schedule() {
    if (loading || cancel || sending || !pending.length) {
      return;
    }
    const now = clock.now();
    const next = Math.min(
      pending[0].at + lifetime,
      Math.max(now + (failures ? 0 : 2000), resumeAt)
    );
    cancel = clock.schedule(
      () => {
        cancel = undefined;
        void flush();
      },
      Math.max(0, next - now)
    );
  }
  function track(
    owner: string,
    post: { networkRecommendationToken?: string },
    eventType: string,
    durationMs?: number
  ) {
    const token = post.networkRecommendationToken;
    if (
      !owner ||
      owner === "guest" ||
      owner !== viewer ||
      !token ||
      token.length > 8000 ||
      eventType.length > 40
    ) {
      return;
    }
    if (
      durationMs !== undefined &&
      (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > 1_800_000)
    ) {
      return;
    }
    pending.push({
      at: clock.now(),
      observation: { networkToken: token, eventType, durationMs },
    });
    if (pending.length > capacity) {
      pending.shift();
    }
    checkpoint();
    schedule();
  }
  async function flush() {
    const start = generation;
    if (loading) {
      await loading;
    }
    if (generation !== start || sending || viewer === "guest") {
      return;
    }
    stopTimer();
    prune();
    if (!pending.length) {
      failures = 0;
      resumeAt = 0;
      checkpoint();
      return;
    }
    if (clock.now() < resumeAt) {
      schedule();
      return;
    }
    const epoch = generation;
    const batch = pending.splice(0, capacity);
    active = batch;
    sending = true;
    let retry: Pending[] = [];
    let backoff = 0;
    try {
      const response = await send({
        viewerId: viewer,
        receiptVersion: 1,
        events: batch.map((entry) => entry.observation),
      });
      retry = unresolved(response, batch);
    } catch (error) {
      const status =
        error && typeof error === "object" && "status" in error
          ? error.status
          : undefined;
      if (
        typeof status !== "number" ||
        status >= 500 ||
        status === 408 ||
        status === 429
      ) {
        retry = batch;
        if (
          error &&
          typeof error === "object" &&
          "retryAfter" in error &&
          typeof error.retryAfter === "number" &&
          Number.isFinite(error.retryAfter)
        ) {
          backoff = error.retryAfter * 1000;
        }
      }
    } finally {
      if (epoch === generation) {
        sending = false;
        active = [];
        pending = [...retry, ...pending].slice(-2 * capacity);
        prune();
        failures = retry.length && pending.length ? failures + 1 : 0;
        resumeAt = failures
          ? clock.now() +
            Math.min(
              lifetime,
              Math.max(backoff, 2000 * 2 ** Math.min(failures, 5))
            )
          : 0;
        checkpoint();
        schedule();
      }
    }
  }
  return { setViewer, track, flush };
}
