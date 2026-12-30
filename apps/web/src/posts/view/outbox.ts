const MAX_BATCH = 100;
const MAX_PENDING = 500;
const RETENTION_MS = 15 * 60_000;
const storageKey = "asm:pending-views:v1";

// Keep unacknowledged observations across reloads in this tab only. The server
// checks the expected account and serializes every claim against PostgreSQL.
export function createViewOutbox(
  viewerId: string,
  confirm: (results: Record<string, number>) => void
) {
  const pending = new Map<string, number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending = false;
  let failures = 0;
  let stopped = false;
  function persist() {
    try {
      if (pending.size) {
        window.sessionStorage.setItem(
          storageKey,
          JSON.stringify({ viewerId, rows: [...pending] })
        );
      } else {
        window.sessionStorage.removeItem(storageKey);
      }
    } catch {
      // A storage quota or private browsing restriction leaves the memory queue active.
    }
  }
  function trim() {
    const now = Date.now();
    for (const [id, at] of pending) {
      if (at > now || now - at >= RETENTION_MS || pending.size > MAX_PENDING) {
        pending.delete(id);
      }
    }
  }
  function schedule(delay: number) {
    if (!stopped && pending.size && !sending && !timer) {
      timer = setTimeout(flush, delay);
    }
  }
  async function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (sending || stopped) {
      return;
    }
    trim();
    persist();
    if (!pending.size) {
      return;
    }
    const postIds = [...pending.keys()].slice(0, MAX_BATCH);
    sending = true;
    let retryAfter = 0;
    let acknowledged = false;
    try {
      const response = await fetch("/api/views/batch", {
        body: JSON.stringify({ client: "web", postIds, viewerId }),
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        method: "POST",
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) {
        const body = (await response.json()) as {
          results?: Record<string, number>;
          unavailableIds?: unknown;
        };
        if (!stopped && body.results) {
          const unavailable = new Set(
            Array.isArray(body.unavailableIds) ? body.unavailableIds : []
          );
          const confirmed: Record<string, number> = {};
          for (const id of postIds) {
            const count = body.results[id];
            if (Number.isSafeInteger(count) && count >= 0) {
              confirmed[id] = count;
            }
          }
          confirm(confirmed);
          for (const id of postIds) {
            if (Object.hasOwn(confirmed, id) || unavailable.has(id)) {
              pending.delete(id);
            }
          }
          persist();
          acknowledged = postIds.every((id) => !pending.has(id));
        }
      } else if (
        response.status < 500 &&
        ![401, 408, 429].includes(response.status)
      ) {
        acknowledged = true;
      } else {
        retryAfter = Number(response.headers.get("retry-after")) * 1000;
      }
    } catch {
      // A lost response may already have committed. Retry the same account and IDs.
    } finally {
      sending = false;
      if (!stopped) {
        if (acknowledged) {
          for (const id of postIds) {
            pending.delete(id);
          }
          failures = 0;
          persist();
          schedule(800);
        } else {
          failures += 1;
          const backoff = Math.min(60_000, 1500 * 2 ** (failures - 1));
          schedule(
            Math.max(
              backoff,
              Number.isFinite(retryAfter)
                ? Math.min(RETENTION_MS, retryAfter)
                : 0
            )
          );
        }
      }
    }
  }
  try {
    const saved = JSON.parse(
      window.sessionStorage.getItem(storageKey) ?? "null"
    );
    if (saved?.viewerId === viewerId && Array.isArray(saved.rows)) {
      for (const row of saved.rows.slice(-MAX_PENDING)) {
        if (
          Array.isArray(row) &&
          typeof row[0] === "string" &&
          Number.isFinite(row[1])
        ) {
          pending.set(row[0], row[1]);
        }
      }
    }
  } catch {
    // Ignore malformed or inaccessible tab storage.
  }
  trim();
  persist();
  schedule(800);
  const onHide = () => {
    if (!failures) {
      void flush();
    }
  };
  const onVisibility = () => {
    if (window.document.hidden) {
      onHide();
    }
  };
  window.document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onHide);
  return {
    mark(id: string) {
      if (stopped || pending.has(id)) {
        return;
      }
      pending.set(id, Date.now());
      trim();
      persist();
      if (!failures && pending.size >= MAX_BATCH) {
        void flush();
      } else {
        schedule(800);
      }
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      window.document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onHide);
    },
  };
}
