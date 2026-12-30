// Batched view increments for post cards. Web's useIncrementViewMutation
// collects viewed ids and POSTs /api/views/batch after an 800ms debounce
// (max 100 per batch); the response counts reconcile the rendered numbers
// through onViewCounts. Same shape here, framework-free: mark() buffers,
// flush() sends with the caller's apiBase + session cookie.

import { submitViewBatch } from "./feed-api";
import { viewStorage } from "./view-snapshot";
import type { ViewStorage } from "./view-snapshot";

const FLUSH_DELAY_MS = 800;
const MAX_BATCH = 100;
const MAX_PENDING = 500;
const RETENTION_MS = 15 * 60_000;
// How many posts stay "already counted" for the session. A few screens of
// scrolling is plenty; the server dedupes per (user, post) regardless, so this
// only suppresses redundant requests.
const COUNTED_LIMIT = 300;

interface BatcherOptions {
  apiBase: string;
  cookie?: string;
  viewerId: string;
  getCookie?: () => Promise<string | null | undefined>;
}

export class ViewBatcher {
  private readonly storage?: ViewStorage;
  private writes = Promise.resolve();
  private restoring = false;
  private consecutiveFailures = 0;
  private flushing = false;
  private generation = 0;
  private latest: BatcherOptions | null = null;
  // Called with reconciled counts after every flush (view-count display).
  public onFlush: ((counts: Record<string, number>) => void) | null = null;
  private pending = new Map<string, number>();
  // Ids already counted this session. Without this, a post that scrolls out of
  // view and back is re-marked as soon as the previous batch drains, so a slow
  // scroll produced a stream of one-id flushes (the `batchSize: 1` pattern in
  // the dev log). The server already dedupes per (user, post), so those extra
  // requests bought nothing. Bounded, and cleared with the session.
  private counted = new Map<string, number>();
  private counts = new Map<string, number>();
  private listeners = new Set<() => void>();
  private readonly now: () => number;
  private countedOrder: string[] = [];
  private maxCounted: number;
  private submit: (
    postIds: string[],
    options: BatcherOptions
  ) => Promise<Record<string, number | null>>;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    submit: (
      postIds: string[],
      options: BatcherOptions
    ) => Promise<Record<string, number | null>> = submitViewBatch,
    options: {
      storage?: ViewStorage;
      maxCounted?: number;
      now?: () => number;
    } = {}
  ) {
    this.storage = options.storage;
    this.submit = submit;
    this.now = options.now ?? Date.now;
    this.maxCounted = Math.max(1, options.maxCounted ?? COUNTED_LIMIT);
  }

  // Serialize snapshots so a delayed write cannot undo an acknowledgement or logout.
  private save() {
    const { storage } = this;
    if (!storage || this.restoring) {
      return;
    }
    const { generation } = this;
    this.writes = this.writes
      .then(() => {
        if (generation !== this.generation) {
          return;
        }
        const { latest } = this;
        return storage.write(
          latest && this.pending.size
            ? {
                viewerId: latest.viewerId,
                apiBase: latest.apiBase,
                rows: [...this.pending],
              }
            : undefined
        );
      })
      .catch(() => {
        // Cache failures leave the in-memory queue active.
      });
  }

  async resume(options: BatcherOptions) {
    this.syncViewer(options.viewerId, options.apiBase);
    if (!this.storage || !options.viewerId || this.restoring) {
      return;
    }
    this.latest = options;
    this.restoring = true;
    const { generation } = this;
    await this.writes;
    if (generation !== this.generation) {
      return;
    }
    const saved = await this.storage.read().catch(() => null);
    if (generation !== this.generation) {
      return;
    }
    const now = this.now();
    if (
      saved?.viewerId === options.viewerId &&
      saved.apiBase === options.apiBase &&
      Array.isArray(saved.rows)
    ) {
      const restored = new Map<string, number>();
      for (const row of saved.rows.slice(-MAX_PENDING)) {
        if (
          Array.isArray(row) &&
          typeof row[0] === "string" &&
          Number.isFinite(row[1]) &&
          row[1] <= now &&
          now - row[1] < RETENTION_MS &&
          !this.counted.has(row[0])
        ) {
          restored.set(row[0], row[1]);
        }
      }
      this.pending = new Map(
        [...restored, ...this.pending].slice(-MAX_PENDING)
      );
    }
    this.restoring = false;
    if (saved || this.pending.size) {
      this.save();
    }
    this.scheduleFlush();
  }

  private remember(postId: string): void {
    if (this.counted.has(postId)) {
      return;
    }
    this.counted.set(postId, this.now());
    this.countedOrder.push(postId);
    while (this.countedOrder.length > this.maxCounted) {
      const oldest = this.countedOrder.shift();
      if (oldest !== undefined) {
        this.counted.delete(oldest);
        this.counts.delete(oldest);
      }
    }
  }

  syncViewer(viewerId: string | undefined, apiBase?: string): void {
    if (
      this.latest &&
      (this.latest.viewerId !== viewerId ||
        (apiBase !== undefined && this.latest.apiBase !== apiBase))
    ) {
      this.reset();
    }
  }

  markVisible(
    ids: Iterable<string>,
    viewerId: string | undefined,
    options: Omit<BatcherOptions, "viewerId">
  ): void {
    this.syncViewer(viewerId, options.apiBase);
    if (!viewerId) {
      return;
    }
    const scoped = { ...options, viewerId };
    for (const id of ids) {
      this.mark(id, scoped);
    }
  }

  mark(postId: string, options: BatcherOptions): void {
    this.syncViewer(options.viewerId, options.apiBase);
    if (!options.viewerId) {
      return;
    }
    // Already counted this session: counting again would only re-send an id the
    // server has already recorded for this viewer.
    const countedAt = this.counted.get(postId);
    if (countedAt !== undefined && this.now() - countedAt < 15 * 60 * 1000) {
      return;
    }
    if (countedAt !== undefined) {
      this.counted.delete(postId);
      this.countedOrder = this.countedOrder.filter((id) => id !== postId);
    }
    this.latest = { ...options };
    const now = this.now();
    const queuedAt = this.pending.get(postId);
    if (queuedAt === undefined || now - queuedAt >= RETENTION_MS) {
      this.pending.delete(postId);
      this.pending.set(postId, now);
      const oldest = this.pending.keys().next().value;
      if (this.pending.size > MAX_PENDING && oldest !== undefined) {
        this.pending.delete(oldest);
      }
      this.save();
    }
    this.scheduleFlush();
  }

  // Starts the flush timer only when none runs and work remains, so a slow
  // request cannot stack parallel batches.
  private scheduleFlush(): void {
    if (!this.flushing && !this.timer && this.pending.size > 0) {
      const delay = Math.min(
        60_000,
        FLUSH_DELAY_MS * 2 ** this.consecutiveFailures
      );
      this.timer = setTimeout(() => {
        void this.flush();
      }, delay);
    }
  }

  async flush(): Promise<Record<string, number>> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.flushing || this.restoring) {
      return {};
    }
    const now = this.now();
    for (const [id, at] of this.pending) {
      if (at > now || now - at >= RETENTION_MS) {
        this.pending.delete(id);
      }
    }
    const observations = [...this.pending].slice(0, MAX_BATCH);
    const batch = observations.map(([id]) => id);
    if (batch.length === 0 || !this.latest) {
      this.save();
      this.consecutiveFailures = 0;
      return {};
    }
    this.flushing = true;
    const { generation } = this;
    try {
      const options = this.latest;
      const cookie = options.getCookie
        ? await options.getCookie()
        : options.cookie;
      // Resolving the cookie can span an account switch.
      if (generation !== this.generation) {
        return {};
      }
      const counts = await this.submit(batch, {
        apiBase: options.apiBase,
        cookie: cookie ?? undefined,
        viewerId: options.viewerId,
      });
      if (generation !== this.generation) {
        return {};
      }
      let unresolved = false;
      const confirmed: Record<string, number> = {};
      for (const [postId, observedAt] of observations) {
        if (this.pending.get(postId) !== observedAt) {
          continue;
        }
        const count = Object.hasOwn(counts, postId)
          ? counts[postId]
          : undefined;
        if (count === null) {
          this.pending.delete(postId);
        } else if (
          typeof count === "number" &&
          Number.isSafeInteger(count) &&
          count >= 0
        ) {
          this.pending.delete(postId);
          this.remember(postId);
          confirmed[postId] = this.count(postId, count);
          this.counts.set(postId, confirmed[postId]);
        } else {
          // Rotate unresolved rows behind new work without extending retention.
          this.pending.delete(postId);
          this.pending.set(postId, observedAt);
          unresolved = true;
        }
      }
      this.consecutiveFailures = unresolved
        ? Math.min(7, this.consecutiveFailures + 1)
        : 0;
      this.onFlush?.(confirmed);
      for (const listener of this.listeners) {
        listener();
      }
      return confirmed;
    } catch {
      // Keep each original timestamp until a response arrives. A long outage
      // cannot extend the retention window or retire an entire batch.
      if (generation === this.generation) {
        this.consecutiveFailures = Math.min(7, this.consecutiveFailures + 1);
      }
      return {};
    } finally {
      if (generation === this.generation) {
        this.flushing = false;
        this.save();
        // A batch caps at MAX_BATCH; keep draining while work remains.
        this.scheduleFlush();
      }
    }
  }

  reset(): void {
    this.generation += 1;
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = null;
    this.pending.clear();
    this.counted.clear();
    this.countedOrder = [];
    this.counts.clear();
    this.latest = null;
    this.restoring = false;
    this.save();
    this.flushing = false;
    this.consecutiveFailures = 0;
    for (const listener of this.listeners) {
      listener();
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  count(postId: string, fallback: number): number {
    return Math.max(fallback, this.counts.get(postId) ?? 0);
  }

  get size(): number {
    return this.pending.size;
  }
}

// Process-wide view batcher used by feed lists.
export const viewBatcher = new ViewBatcher(submitViewBatch, {
  storage: viewStorage,
});
