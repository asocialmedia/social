// Recommendation signals for the reel, ported from web's
// RecommendationTracker + recommendation queue. A gust that becomes the
// active card logs IMPRESSION + VIEW_START once, VIEW_COMPLETE after 8s on
// screen, and DWELL with the watched duration when it leaves. Events queue
// and flush after 2s or at 50 events, like web. Signed-in viewers only
// (the route 401s guests). Framework-free: timers and the sender are
// injected so the whole flow unit-tests without a clock.
import type { RecommendationEvent, RecommendationEventType } from "./gusts-api";

export const FLUSH_DELAY_MS = 2000;
export const MAX_QUEUE = 50;
export const VIEW_COMPLETE_MS = 8000;

export type Timer = ReturnType<typeof setTimeout>;

export interface TrackerClock {
  clearTimeout: (timer: Timer) => void;
  now: () => number;
  setTimeout: (run: () => void, ms: number) => Timer;
}

export const systemClock: TrackerClock = {
  clearTimeout: (timer) => clearTimeout(timer),
  now: () => Date.now(),
  setTimeout: (run, ms) => setTimeout(run, ms),
};

export class RecommendationQueue {
  private pending: { event: RecommendationEvent; at: number }[] = [];
  private failures = 0;
  private sending = false;
  private closed = false;
  private finishing = false;
  private requested = false;
  private timer: Timer | null = null;
  private readonly clock: TrackerClock;
  private readonly send: (events: RecommendationEvent[]) => Promise<void>;

  constructor(
    send: (events: RecommendationEvent[]) => Promise<void>,
    clock: TrackerClock = systemClock
  ) {
    this.send = send;
    this.clock = clock;
  }

  // The third argument is either a dwell duration or a second event type
  // piggybacking on the same flush setup: the reel start logs IMPRESSION +
  // VIEW_START together, so both call shapes are supported and stay green
  // no matter which one lands.
  push(
    eventType: RecommendationEventType,
    postId: string,
    durationMsOrSecondType?: number | RecommendationEventType,
    secondPostId?: string,
    requestId?: string
  ) {
    if (this.closed || this.finishing) {
      return;
    }
    const at = this.clock.now();
    const enqueue = (event: RecommendationEvent) => {
      if (event.eventType !== "IMPRESSION") {
        event.eventId = `${at.toString(36)}-${Math.random().toString(36).slice(2)}`;
      }
      this.pending.push({ at, event });
    };
    enqueue({
      eventType,
      postId,
      ...(requestId ? { requestId } : {}),
      ...(typeof durationMsOrSecondType === "number"
        ? { durationMs: Math.max(0, Math.round(durationMsOrSecondType)) }
        : {}),
    });
    if (typeof durationMsOrSecondType === "string" && secondPostId) {
      enqueue({ eventType: durationMsOrSecondType, postId: secondPostId });
    }
    this.pending = this.pending.slice(-500);
    if (this.pending.length >= MAX_QUEUE && !this.failures) {
      void this.flush();
    } else {
      this.schedule();
    }
  }

  private schedule() {
    if (
      this.timer !== null ||
      this.closed ||
      this.sending ||
      !this.pending.length
    ) {
      return;
    }
    this.timer = this.clock.setTimeout(
      () => {
        this.timer = null;
        void this.flush();
      },
      FLUSH_DELAY_MS * 2 ** Math.min(5, this.failures)
    );
  }

  get size(): number {
    return this.pending.length;
  }

  // Drain already collected work once when a surface leaves. Never retry
  // a failed batch after teardown or mix it with the next reader's queue.
  finish() {
    this.finishing = true;
    void this.flush();
  }

  close() {
    this.closed = true;
    this.pending = [];
    if (this.timer !== null) {
      this.clock.clearTimeout(this.timer);
    }
    this.timer = null;
  }

  async flush(): Promise<void> {
    if (this.closed) {
      return;
    }
    if (this.sending) {
      this.requested = true;
      return;
    }
    if (this.timer !== null) {
      this.clock.clearTimeout(this.timer);
    }
    this.timer = null;
    const now = this.clock.now();
    this.pending = this.pending.filter(
      ({ at }) => at <= now && now - at < 15 * 60_000
    );
    if (!this.pending.length) {
      if (this.finishing) {
        this.close();
      }
      return;
    }
    const batch = this.pending.splice(0, MAX_QUEUE);
    this.sending = true;
    try {
      await this.send(batch.map(({ event }) => event));
      this.failures = 0;
    } catch (error) {
      const status =
        error && typeof error === "object" && "status" in error
          ? error.status
          : undefined;
      if (
        !this.closed &&
        !this.finishing &&
        (typeof status !== "number" ||
          status >= 500 ||
          status === 408 ||
          status === 429)
      ) {
        this.pending = [...batch, ...this.pending].slice(-500);
        this.failures += 1;
      } else {
        this.failures = 0;
      }
    } finally {
      this.sending = false;
      const drain = this.finishing || (this.requested && !this.failures);
      this.requested = false;
      if (drain) {
        void this.flush();
      } else {
        this.schedule();
      }
    }
  }
}
