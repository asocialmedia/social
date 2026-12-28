import {
  externalSubscription,
  activeNetworkInterests,
  warmDiscoveryHead,
  externalNetworkPostAllowed,
  externalNetworkPostRecommended,
} from "@asm/protocols/discovery";
import type { DiscoveryMode } from "@asm/protocols/discovery";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { authClient } from "@/features/auth/lib/auth-client";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { withAuthHeaders } from "@/lib/network/auth-headers";

import type { BlueskyReadContext } from "../lib/bluesky-feed";
import { createBlueskyFeed } from "../lib/bluesky-feed";
import {
  subscribeFeedForeground,
  subscribeFeedReads,
} from "../lib/feed-events";
import { useExternalFollowRevision } from "./use-external-follow";

export function useBlueskyFeed(
  mode: DiscoveryMode,
  enabled: boolean,
  viewer?: string,
  following = false,
  context: Pick<
    BlueskyReadContext,
    "content" | "surface" | "mixed" | "mastodonOnly"
  > = {}
) {
  const network = useNetworkSettings();
  const active = enabled && network.ready;
  const { content, mixed, surface, mastodonOnly } = context;
  const profile = network.settings.preferences.activeProfileId;
  const maximumLevel = activeNetworkInterests(network.settings.preferences)
    .length
    ? 1
    : 2;
  const revision = useExternalFollowRevision(
    (state) => state.revisions[viewer ?? "guest"] ?? 0
  );
  const read = useMemo(
    () => async (url: string, init: RequestInit) => {
      const cookie = viewer ? await authClient.getCookie() : null;
      return fetch(url, {
        ...init,
        headers: withAuthHeaders(
          {
            ...Object.fromEntries(new Headers(init.headers)),
            "x-asm-client": "mobile",
          },
          cookie
        ),
      });
    },
    [viewer]
  );
  const warmScope = JSON.stringify([viewer ?? "guest", network.scope]);
  const store = useMemo(
    () =>
      createBlueskyFeed(getApiBaseUrl(), mode, read, following, {
        content,
        maximumLevel,
        warmScope,
        locale: network.locale,
        mixed,
        mastodonOnly,
        profile,
        scope: network.scope,
        surface,
      }),
    [
      mode,
      warmScope,
      read,
      following,
      network.scope,
      network.locale,
      content,
      maximumLevel,
      mixed,
      mastodonOnly,
      surface,
      profile,
    ]
  );
  const state = useSyncExternalStore(
    store.subscribe,
    store.snapshot,
    store.snapshot
  );
  useEffect(() => {
    if (
      !active ||
      following ||
      content === "video" ||
      surface === "explore" ||
      state.status !== "success" ||
      state.sourceStatus
    ) {
      return;
    }
    const timer = setTimeout(() => {
      if (AppState.currentState === "active") {
        warmDiscoveryHead({
          warmScope,
          baseUrl: getApiBaseUrl(),
          fetch: read,
          locale: network.locale,
          profile,
          content: "video",
          mixed,
          federated: mixed,
          mastodonOnly,
          mode: viewer ? "personalized" : "latest",
        });
      }
    }, 900);
    return () => clearTimeout(timer);
  }, [
    active,
    following,
    content,
    surface,
    state.status,
    state.sourceStatus,
    warmScope,
    read,
    network.locale,
    profile,
    mixed,
    mastodonOnly,
    viewer,
  ]);
  useEffect(() => {
    if (!active) {
      return;
    }
    store.activate();
    const unsubscribe = subscribeFeedForeground(store.activate);
    return () => {
      unsubscribe();
      store.pause();
    };
  }, [active, store]);
  useEffect(() => {
    if (!active) {
      return;
    }
    return subscribeFeedReads(
      viewer,
      externalSubscription(following, Boolean(mixed), Boolean(mastodonOnly)),
      async () => {
        await store.recover();
        await store.probe();
      },
      network.locale,
      following ? undefined : mode
    );
  }, [
    active,
    mode,
    store,
    viewer,
    following,
    network.locale,
    mixed,
    mastodonOnly,
  ]);
  useEffect(() => {
    if (active && revision > 0) {
      void store.refresh();
    }
  }, [active, revision, store]);
  const posts = useMemo(
    () => state.pages.flatMap((page) => page.items),
    [state.pages]
  );
  const retryAt = state.sourceStatus?.retryAt;
  useEffect(() => {
    if (!active || !retryAt) {
      return;
    }
    const timer = setTimeout(
      () => {
        if (store.snapshot().pages.some((page) => page.items.length)) {
          void store.probe();
        } else {
          void store.refresh();
        }
      },
      Math.max(1000, retryAt - Date.now())
    );
    return () => clearTimeout(timer);
  }, [active, retryAt, store]);
  useEffect(() => store.dispose, [store]);
  return {
    ...state,
    acceptNew: store.acceptNew,
    fetchNext: store.fetchNext,
    hasMore: Boolean(
      state.pages.at(-1)?.cursor || state.pages.at(-1)?.nextPosition
    ),
    newItems: state.newItems.filter(
      (post) =>
        network.ready &&
        (following
          ? externalNetworkPostAllowed(
              post,
              network.settings.preferences,
              network.settings.topicScope
            )
          : externalNetworkPostRecommended(
              post,
              network.settings.preferences,
              undefined,
              network.settings.topicScope
            ))
    ),
    posts,
    refresh: store.refresh,
    retry: store.retry,
  };
}
