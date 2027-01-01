import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { authClient } from "@/features/auth/lib/auth-client";
import { useInstall } from "@/features/auth/state/install";
import { useSessionContext } from "@/features/auth/state/session";
import { useFollowStateStore } from "@/features/feed/state/follow-state-store";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { registerViewerCache } from "@/lib/offline/logout";

import {
  fetchProfileByUsername,
  fetchProfileFeedPage,
  mutateFollow,
} from "./profile-api";
import type { ProfileFeedPage } from "./profile-api";
import {
  BoundedProfileCache,
  PROFILE_FEED_STALE_MS,
  PROFILE_STALE_MS,
} from "./profile-cache";
import { appendProfilePage } from "./profile-pagination";
import type { ProfileWindow } from "./profile-pagination";
import type { ProfileViewTab } from "./profile-tab-memory";
import type {
  ProfileFeedView,
  ProfileHeaderProfile,
} from "./profile-view-model";
import { SingleFlight } from "./single-flight";

export { fetchProfileUserList } from "./profile-api";
export type {
  FollowInfo,
  FollowMutationResult,
  ProfileListKind,
  ProfileUserListItem,
} from "./profile-api";

const PROFILE_CACHE_LIMIT = 20;
const PROFILE_FEED_CACHE_LIMIT = 60;

const profileCache = new BoundedProfileCache<ProfileHeaderProfile>({
  maxEntries: PROFILE_CACHE_LIMIT,
  staleMs: PROFILE_STALE_MS,
});
const profileFeedCache = new BoundedProfileCache<ProfileWindow>({
  maxEntries: PROFILE_FEED_CACHE_LIMIT,
  staleMs: PROFILE_FEED_STALE_MS,
});

function cacheKey(viewerId: string, username: string): string {
  return `${viewerId}:${username.trim().toLowerCase()}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Couldn't load this profile";
}

// One request per cache key, shared between a press-in prefetch and the screen
// that later mounts for the same profile. Without this the two would race and
// fire duplicate fetches for the same user.
const profileRequests = new SingleFlight();

// Follow toggles in flight per profile key. Without this a rapid double-tap
// reads the optimistic state of the first tap as its base and fires two
// mutations; whichever response lands last wins, which can leave the button
// showing the opposite of the server state (audit S0-4). While a toggle is in
// flight further taps are ignored — the button also disables itself via
// followPending in the screen, this is the store-level backstop.
const followInFlight = new Set<string>();

let cacheGeneration = 0;

function loadProfile(key: string, usernameKey: string): Promise<void> {
  const generation = cacheGeneration;
  return profileRequests.run(key, async () => {
    try {
      const cookie = await authClient.getCookie();
      const options = { apiBase: getApiBaseUrl(), cookie };
      // The username endpoint includes total counts and the viewer's follow relation.
      const data = await fetchProfileByUsername(usernameKey, options);
      if (generation !== cacheGeneration) {
        return;
      }
      profileCache.setData(key, data);
    } catch (error) {
      if (generation !== cacheGeneration) {
        return;
      }
      // A failure after a prefetch still records the error, so a later mount
      // shows the retry state instead of silently fetching forever.
      profileCache.setError(key, errorMessage(error));
    }
  });
}

// Warms the profile cache ahead of navigation. Call from onPressIn so the
// request is already in flight by the time the route mounts, which lets the
// screen paint its real content immediately instead of a full-screen spinner.
// Prefetching is best effort: failures land in the cache as an error state and
// the screen retries normally.
export function usePrefetchProfile(): (
  username: string | null | undefined
) => void {
  const { user: sessionUser } = useSessionContext();
  const viewerKey = sessionUser?.id ?? "guest";
  return useCallback(
    (username: string | null | undefined) => {
      const usernameKey = username?.trim().toLowerCase();
      if (!usernameKey) {
        return;
      }
      const key = cacheKey(viewerKey, usernameKey);
      // A fresh entry needs no request, and an in-flight one is already being
      // awaited, so both cases return without touching the network.
      if (profileCache.isFresh(key) || profileRequests.has(key)) {
        return;
      }
      profileCache.markStale(key);
      void loadProfile(key, usernameKey);
    },
    [viewerKey]
  );
}

function feedKind(tab: ProfileViewTab): ProfileFeedPage["kind"] {
  if (tab === "media") {
    return "media";
  }
  return tab === "eddies" ? "replies" : "posts";
}

function profileStatus(
  resource: ReturnType<BoundedProfileCache<ProfileHeaderProfile>["read"]>
): "error" | "loading" | "success" {
  if (resource.status === "error") {
    return "error";
  }
  return resource.data ? "success" : "loading";
}

function feedStatus(
  isLoadingMore: boolean,
  resource: ReturnType<BoundedProfileCache<ProfileWindow>["read"]>
): "error" | "idle" | "loading" | "loading-more" | "success" {
  if (isLoadingMore) {
    return "loading-more";
  }
  if (resource.status === "error") {
    return "error";
  }
  if (resource.status === "idle") {
    return "idle";
  }
  return resource.data ? "success" : "loading";
}

export function useProfile(username: string): {
  profile: ProfileHeaderProfile | null;
  refresh: () => Promise<void>;
  status: "error" | "loading" | "success";
  reload: () => void;
  follow: (next: boolean) => Promise<boolean>;
  isFollowing: boolean;
} {
  const { user: sessionUser } = useSessionContext();
  const viewerKey = sessionUser?.id ?? "guest";
  const usernameKey = username.trim().toLowerCase();
  const key = cacheKey(viewerKey, username);
  const resource = useSyncExternalStore(
    profileCache.subscribe,
    () => profileCache.read(key),
    () => profileCache.read(key)
  );
  const { runWithInstallToken } = useInstall();
  const [reloadToken, setReloadToken] = useState(0);
  const reload = useCallback(() => {
    if (key) {
      profileCache.markStale(key);
      setReloadToken((value) => value + 1);
    }
  }, [key]);

  useEffect(() => {
    void reloadToken;
    if (!usernameKey || profileCache.isFresh(key)) {
      return;
    }
    profileCache.markStale(key);
    // Deliberately no "is this still mounted" guard: the cache write is keyed
    // and idempotent, so letting it land after unmount is what makes a
    // press-in prefetch pay off. Skipping an unmounted screen's result is what
    // left the next mount staring at a spinner.
    void loadProfile(key, usernameKey);
    // reloadToken intentionally re-runs the effect after markStale.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [key, reloadToken, usernameKey]);

  const follow = useCallback(
    async (next: boolean) => {
      if (followInFlight.has(key)) {
        return false;
      }
      const current = profileCache.read(key).data;
      if (!current) {
        return false;
      }
      followInFlight.add(key);
      const previous: ProfileHeaderProfile = {
        ...current,
        _count: { ...current._count },
        isFollowing: current.isFollowing,
      };
      const optimistic: ProfileHeaderProfile = {
        ...current,
        _count: {
          ...current._count,
          followers: Math.max(0, current._count.followers + (next ? 1 : -1)),
        },
        isFollowing: next,
      };
      profileCache.setData(key, optimistic);
      try {
        const result = await runWithInstallToken(
          async () =>
            mutateFollow(current.id, next, {
              apiBase: getApiBaseUrl(),
              cookie: await authClient.getCookie(),
            }),
          (value) => value.kind === "install-token-required"
        );
        if (result?.kind !== "success") {
          profileCache.setData(key, previous);
          followInFlight.delete(key);
          return false;
        }
        profileCache.setData(key, {
          ...optimistic,
          _count: { ...optimistic._count, followers: result.followers },
          isFollowing: result.isFollowedByUser,
        });
        // Post cards by this author read the shared entry.
        useFollowStateStore
          .getState()
          .setFollowing(current.id, result.isFollowedByUser);
        followInFlight.delete(key);
        return result.isFollowedByUser === next;
      } catch {
        profileCache.setData(key, previous);
        followInFlight.delete(key);
        return false;
      }
    },
    [key, runWithInstallToken]
  );

  // Pull-to-refresh for the header. `reload` cannot be reused here: it only
  // marks the entry stale and nudges the first-load effect, and that effect
  // bails on a fresh entry, so nothing would be refetched. This calls the
  // loader directly, which is single-flighted, so a refresh already in flight
  // joins the same request rather than duplicating it.
  const refresh = useCallback(async () => {
    if (!key) {
      return;
    }
    profileCache.markStale(key);
    await loadProfile(key, usernameKey);
  }, [key, usernameKey]);

  return {
    follow,
    isFollowing: resource.data?.isFollowing ?? false,
    profile: resource.data,
    refresh,
    reload,
    status: profileStatus(resource),
  };
}

export function useProfileFeed({
  enabled,
  tab,
  username,
}: {
  enabled: boolean;
  tab: ProfileViewTab;
  username: string;
}): ProfileFeedView {
  const { user: sessionUser } = useSessionContext();
  const viewerKey = sessionUser?.id ?? "guest";
  const usernameKey = username.trim().toLowerCase();
  const profileKey = cacheKey(viewerKey, usernameKey);
  const tabEnabled =
    enabled && (Boolean(sessionUser) || tab === "posts" || tab === "gusts");
  const profileResource = useSyncExternalStore(
    profileCache.subscribe,
    () => profileCache.read(profileKey),
    () => profileCache.read(profileKey)
  );
  const userId = profileResource.data?.id ?? null;
  const key = `${profileKey}:${tab}`;
  const kind = feedKind(tab);
  const resource = useSyncExternalStore(
    profileFeedCache.subscribe,
    () => profileFeedCache.read(key),
    () => profileFeedCache.read(key)
  );
  const inFlightKeys = useRef(new Set<string>());
  const keyVersions = useRef(new Map<string, number>());
  const [loadingMoreKey, setLoadingMoreKey] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    void reloadToken;
    if (!tabEnabled || !userId || profileFeedCache.isFresh(key)) {
      return;
    }
    const versions = keyVersions.current;
    const pending = inFlightKeys.current;
    let active = true;
    const generation = cacheGeneration;
    const version = (versions.get(key) ?? 0) + 1;
    versions.set(key, version);
    profileFeedCache.markStale(key);
    void (async () => {
      if (pending.has(key)) {
        return;
      }
      pending.add(key);
      try {
        const cookie = await authClient.getCookie();
        const page = await fetchProfileFeedPage(userId, tab, null, {
          apiBase: getApiBaseUrl(),
          cookie,
        });
        if (
          active &&
          generation === cacheGeneration &&
          (versions.get(key) ?? 0) === version
        ) {
          profileFeedCache.setData(key, appendProfilePage(null, page));
        }
      } catch (error) {
        if (
          active &&
          generation === cacheGeneration &&
          (versions.get(key) ?? 0) === version
        ) {
          profileFeedCache.setError(key, errorMessage(error));
        }
      }
      if ((versions.get(key) ?? 0) === version) {
        pending.delete(key);
      }
    })();
    return () => {
      active = false;
      if ((versions.get(key) ?? 0) === version) {
        pending.delete(key);
      }
    };
    // reloadToken intentionally re-runs the effect after markStale.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [key, reloadToken, tab, tabEnabled, userId]);

  const fetchNext = useCallback(() => {
    const current = profileFeedCache.read(key).data;
    if (
      !tabEnabled ||
      !userId ||
      !current?.nextCursor ||
      inFlightKeys.current.has(key)
    ) {
      return;
    }
    const requestKey = `${key}:${current.nextCursor}`;
    if (inFlightKeys.current.has(requestKey)) {
      return;
    }
    const generation = cacheGeneration;
    const version = keyVersions.current.get(key) ?? 0;
    inFlightKeys.current.add(requestKey);
    setLoadingMoreKey(key);
    profileFeedCache.patch(key, { error: null, status: "success" });
    void (async () => {
      try {
        const cookie = await authClient.getCookie();
        const page = await fetchProfileFeedPage(
          userId,
          tab,
          current.nextCursor,
          { apiBase: getApiBaseUrl(), cookie }
        );
        if (
          generation === cacheGeneration &&
          (keyVersions.current.get(key) ?? 0) === version
        ) {
          profileFeedCache.setData(key, appendProfilePage(current, page));
        }
      } catch (error) {
        if (
          generation === cacheGeneration &&
          (keyVersions.current.get(key) ?? 0) === version
        ) {
          profileFeedCache.patch(key, { error: errorMessage(error) });
        }
      }
      if ((keyVersions.current.get(key) ?? 0) === version) {
        setLoadingMoreKey((pendingKey) =>
          pendingKey === key ? null : pendingKey
        );
      }
      inFlightKeys.current.delete(requestKey);
    })();
  }, [key, tab, tabEnabled, userId]);

  const retry = useCallback(() => {
    if (!tabEnabled || !userId) {
      return;
    }
    profileFeedCache.markStale(key);
    setReloadToken((value) => value + 1);
  }, [key, tabEnabled, userId]);

  // A pull replaces page one and its cursor. Scoped per tab key so a slow
  // pagination request on another tab never blocks refreshing this one, and
  // bumps the key version so an older append cannot overwrite page one.
  const [refreshingKey, setRefreshingKey] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    if (!tabEnabled || !userId || inFlightKeys.current.has(key)) {
      return;
    }
    const generation = cacheGeneration;
    const version = (keyVersions.current.get(key) ?? 0) + 1;
    keyVersions.current.set(key, version);
    inFlightKeys.current.add(key);
    setLoadingMoreKey((pendingKey) => (pendingKey === key ? null : pendingKey));
    setRefreshingKey(key);
    try {
      const cookie = await authClient.getCookie();
      const page = await fetchProfileFeedPage(userId, tab, null, {
        apiBase: getApiBaseUrl(),
        cookie,
      });
      if (
        generation === cacheGeneration &&
        (keyVersions.current.get(key) ?? 0) === version
      ) {
        profileFeedCache.setData(key, appendProfilePage(null, page));
      }
    } catch (error) {
      // A failed refresh leaves the rows already on screen alone; setError
      // keeps the data, so the pull loader's "failed" chip is the only signal.
      if (
        generation === cacheGeneration &&
        (keyVersions.current.get(key) ?? 0) === version
      ) {
        profileFeedCache.setError(key, errorMessage(error));
      }
    }
    setRefreshingKey((current) => (current === key ? null : current));
    if ((keyVersions.current.get(key) ?? 0) === version) {
      inFlightKeys.current.delete(key);
    }
  }, [key, tab, tabEnabled, userId]);

  const retryFetchNext = resource.status === "error" ? retry : fetchNext;
  const base = {
    boundary: resource.data?.nextCursorAt ?? null,
    error: resource.error,
    hasData: Boolean(resource.data),
    hasMore: Boolean(resource.data?.nextCursor),
    refresh,
    refreshing: refreshingKey === key,
    reload: retry,
    status: feedStatus(loadingMoreKey === key, resource),
  };

  if (kind === "media") {
    return {
      ...base,
      fetchNext: retryFetchNext,
      kind,
      media: resource.data?.kind === "media" ? resource.data.items : [],
      posts: [],
      tab: "media",
    };
  }
  if (kind === "replies") {
    return {
      ...base,
      fetchNext: retryFetchNext,
      kind,
      posts: [],
      replies: resource.data?.kind === "replies" ? resource.data.items : [],
      tab: "eddies",
    };
  }
  const postTab = tab as Extract<ProfileFeedView, { kind: "posts" }>["tab"];
  return {
    ...base,
    fetchNext: retryFetchNext,
    kind,
    posts: resource.data?.kind === "posts" ? resource.data.items : [],
    tab: postTab,
  };
}

registerViewerCache(() => {
  cacheGeneration += 1;
  profileCache.clear();
  profileFeedCache.clear();
});
