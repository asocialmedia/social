// oxlint-disable react/refs, react/exhaustive-effect-dependencies, promise/prefer-await-to-then, promise/prefer-await-to-callbacks -- The keyed external store keeps the latest loader in a ref; its shared promise owns request deduplication.
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

interface ResourceState {
  data?: unknown;
  error: string | null;
  loading: boolean;
  updatedAt: number;
  revision: number;
}
const EMPTY: ResourceState = {
  error: null,
  loading: false,
  revision: 0,
  updatedAt: 0,
};
const entries = new Map<string, ResourceState>();
const listeners = new Map<string, Set<() => void>>();
const requests = new Map<string, Promise<void>>();
const expirations = new Map<string, ReturnType<typeof setTimeout>>();
function update(key: string, patch: Partial<ResourceState>) {
  entries.set(key, { ...(entries.get(key) ?? EMPTY), ...patch });
  if (entries.size > 500) {
    for (const candidate of entries.keys()) {
      if (!listeners.get(candidate)?.size && !requests.has(candidate)) {
        clearTimeout(expirations.get(candidate));
        expirations.delete(candidate);
        entries.delete(candidate);
        break;
      }
    }
  }
  for (const listener of listeners.get(key) ?? []) {
    listener();
  }
}
export function seedProtocolResource(key: string, data: unknown) {
  if (!entries.get(key)?.data) {
    update(key, { data });
  }
}
export function invalidateProtocolResources(prefix: string) {
  for (const [key, value] of entries) {
    if (key.startsWith(prefix)) {
      update(key, { revision: value.revision + 1, updatedAt: 0 });
    }
  }
}
export function useProtocolResource<T>(
  key: string,
  read: (
    signal: AbortSignal,
    force: boolean,
    previous: T | undefined
  ) => Promise<T>,
  enabled = true,
  staleMs = 30_000,
  retainMs = 0
) {
  const ephemeral =
    key.startsWith("community-directory:") ||
    key.startsWith("lemmy:") ||
    key.startsWith("mastodon-profile:") ||
    key.startsWith("mastodon-parent:") ||
    key.startsWith("mastodon-author-feed:");
  const loader = useRef(read);
  loader.current = read;
  const subscribe = useCallback(
    (listener: () => void) => {
      if (ephemeral && !enabled) {
        return () => {
          // A disabled view owns no subscription to release.
        };
      }
      clearTimeout(expirations.get(key));
      expirations.delete(key);
      const current = listeners.get(key) ?? new Set<() => void>();
      current.add(listener);
      listeners.set(key, current);
      return () => {
        current.delete(listener);
        if (!current.size) {
          listeners.delete(key);
          if (ephemeral) {
            const release = () => {
              entries.delete(key);
              requests.delete(key);
              expirations.delete(key);
            };
            if (retainMs) {
              expirations.set(key, setTimeout(release, retainMs));
            } else {
              release();
            }
          }
        }
      };
    },
    [key, enabled, ephemeral, retainMs]
  );
  const snapshot = useCallback(() => entries.get(key) ?? EMPTY, [key]);
  const state = useSyncExternalStore(subscribe, snapshot, snapshot);
  const refetch = useCallback(
    (force = true) => {
      if (!enabled) {
        return Promise.resolve();
      }
      const pending = requests.get(key);
      if (pending) {
        return pending;
      }
      const current = entries.get(key);
      if (
        !force &&
        current?.data !== undefined &&
        Date.now() - current.updatedAt < staleMs
      ) {
        return Promise.resolve();
      }
      const revision = current?.revision ?? 0;
      update(key, { error: null, loading: true });
      const readResource = loader.current;
      const request: Promise<void> = Promise.resolve()
        .then(() =>
          readResource(
            AbortSignal.timeout(20_000),
            force,
            current?.data as T | undefined
          )
        )
        .then((data) =>
          requests.get(key) === request &&
          entries.get(key)?.revision === revision
            ? update(key, { data, updatedAt: Date.now() })
            : undefined
        )
        .catch((error: unknown) => {
          if (requests.get(key) !== request) {
            return;
          }
          update(key, {
            ...(ephemeral ? { data: undefined, updatedAt: 0 } : {}),
            error:
              error instanceof Error
                ? error.message
                : "Couldn't load. Please retry.",
          });
        })
        .finally(() => {
          // A late read must not publish into a new session with the same key.
          if (requests.get(key) !== request) {
            return;
          }
          requests.delete(key);
          const latest = entries.get(key)?.revision ?? 0;
          // Wake enabled subscribers again if their invalidation joined this request.
          update(key, {
            loading: false,
            revision: latest === revision ? latest : latest + 1,
          });
        });
      requests.set(key, request);
      return request;
    },
    [enabled, key, staleMs, ephemeral]
  );
  useEffect(() => {
    void refetch(false);
  }, [refetch, state.revision]);
  const patchData = useCallback(
    (patch: (data: T) => T) => {
      const current = entries.get(key);
      if (current?.data !== undefined && current.data !== null) {
        update(key, { data: patch(current.data as T) });
      }
    },
    [key]
  );
  return {
    patchData,
    data: (ephemeral && !enabled ? undefined : state.data) as T | undefined,
    error: state.error,
    loading:
      state.loading || (enabled && state.data === undefined && !state.error),
    refetch,
  };
}
