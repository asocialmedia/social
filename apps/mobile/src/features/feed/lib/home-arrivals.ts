import { isFreshEntry } from "@/lib/cache/persistent-cache";
import type { PersistedEntry } from "@/lib/cache/persistent-cache";
import { readSnapshot, writeSnapshot } from "@/lib/cache/persistent-file";
import { registerViewerCache } from "@/lib/offline/logout";
import { historyLimit } from "@/lib/offline/preferences";

import { safeFeedEntries } from "../state/feed-privacy";

const file = "viewed-home-v1-arrivals";
const key = (viewer: string, id: string) => `home:${viewer}:${id}`;
const day = 86_400_000;
const capacity = () => historyLimit() * 8;

// Shared by Home variants. A receipt suppresses repeat notifications only.
// Page assembly, ranking, offline reading and impression reporting are separate.
export function createHomeArrivals() {
  let recent = new Map<string, PersistedEntry<true>>();
  let generation = 0;
  let loading: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writes = Promise.resolve();
  function trim() {
    while (recent.size > capacity()) {
      const oldest = recent.keys().next();
      if (oldest.done) {
        break;
      }
      recent.delete(oldest.value);
    }
  }
  function hydrate() {
    const start = generation;
    loading ??= (async () => {
      const snapshot = await readSnapshot<true>(file);
      // Upgrading an existing installation should also recognize recent
      // For you views. Never restore post bodies into the arrival index.
      if (start === 0 && !Object.keys(snapshot.entries).length) {
        const previous = await readSnapshot<{ source: string; id: string }>(
          "viewed-home-v1-personalized"
        );
        for (const [scope, entry] of Object.entries(previous.entries)) {
          const [, viewer] = scope.split(":");
          if (
            viewer &&
            entry.data?.source === "bluesky" &&
            scope.endsWith(`|${entry.data.id}`)
          ) {
            snapshot.entries[key(viewer, `bluesky:${entry.data.id}`)] = {
              data: true,
              fetchedAt: entry.fetchedAt,
            };
          }
        }
      }
      const saved = await safeFeedEntries(snapshot.entries);
      if (start !== generation) {
        return;
      }
      const now = Date.now();
      const merged = new Map<string, PersistedEntry<true>>();
      for (const [id, entry] of Object.entries(saved)) {
        if (
          entry.data === true &&
          isFreshEntry(entry, now, day) &&
          !recent.has(id)
        ) {
          merged.set(id, entry);
        }
      }
      for (const [id, entry] of recent) {
        merged.set(id, entry);
      }
      recent = merged;
      trim();
    })().catch(() => {
      // Unavailable cache storage still permits session deduplication.
    });
    return loading;
  }
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    const start = generation;
    writes = writes
      .then(async () => {
        if (start !== generation) {
          return;
        }
        await hydrate();
        if (start !== generation) {
          return;
        }
        return writeSnapshot(file, {
          version: 1,
          entries: Object.fromEntries(recent),
        });
      })
      .catch(() => {
        // Keep the session usable if disk storage becomes unavailable.
      });
    return writes;
  }
  function record(viewer: string, ids: readonly string[]) {
    const now = Date.now();
    let dirty = false;
    for (const id of ids) {
      const name = key(viewer, id);
      if (isFreshEntry(recent.get(name), now, 60_000)) {
        continue;
      }
      recent.delete(name);
      recent.set(name, { data: true, fetchedAt: now });
      dirty = true;
    }
    if (!dirty) {
      return;
    }
    trim();
    if (!timer) {
      timer = setTimeout(flush, 400);
    }
  }
  function unseen<T>(
    viewer: string,
    posts: readonly T[],
    identify: (post: T) => string
  ) {
    const now = Date.now();
    const batch = new Set<string>();
    return posts.filter((post) => {
      const id = identify(post);
      if (
        batch.has(id) ||
        isFreshEntry(recent.get(key(viewer, id)), now, day)
      ) {
        return false;
      }
      batch.add(id);
      return true;
    });
  }
  function clear() {
    generation += 1;
    clearTimeout(timer);
    timer = undefined;
    loading = undefined;
    recent.clear();
    writes = writes
      .then(() => writeSnapshot(file, { version: 1, entries: {} }))
      .catch(() => {
        // Keep the session usable if disk storage becomes unavailable.
      });
    return writes;
  }
  return { hydrate, record, unseen, clear, flush };
}

export const homeArrivals = createHomeArrivals();
registerViewerCache(homeArrivals.clear);
