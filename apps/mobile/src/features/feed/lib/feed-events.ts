import {
  createFeedReadScheduler,
  createFeedWatchdog,
  feedChangeSchema,
  shouldReadFeed,
} from "@asm/protocols/discovery";
import type { FeedChange } from "@asm/protocols/discovery";
import * as Network from "expo-network";
import { fetch as expoFetch } from "expo/fetch";
import { AppState } from "react-native";

import { authClient } from "@/features/auth/lib/auth-client";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { withAuthHeaders } from "@/lib/network/auth-headers";
import { readSseStream } from "@/lib/network/sse-stream";

import { watchFeedConnectivity } from "./feed-connectivity";

const connections = new Map<
  string,
  { listeners: Set<(change: FeedChange) => void>; close: () => void }
>();

export function subscribeFeedForeground(onForeground: () => void) {
  const subscription = AppState.addEventListener("change", (appState) => {
    if (appState === "active") {
      onForeground();
    }
  });
  return () => subscription.remove();
}

export function subscribeFeedEvents(
  viewer: string | undefined,
  locale: string,
  listener: (change: FeedChange) => void
) {
  const key = JSON.stringify([viewer, locale]);
  let connection = connections.get(key);
  if (!connection) {
    const listeners = new Set<(change: FeedChange) => void>();
    let controller: AbortController | undefined;
    let online = true;
    let closed = false;
    const watchdog = createFeedWatchdog(() => {
      controller?.abort();
      controller = undefined;
      sync();
    });
    const sync = () => {
      if (closed || !online || AppState.currentState !== "active") {
        watchdog.clear();
        controller?.abort();
        controller = undefined;
      } else if (!controller) {
        const current = new AbortController();
        controller = current;
        watchdog.reset();
        void readSseStream({
          baseFetch: (url, init) =>
            expoFetch(url, {
              ...init,
              headers: withAuthHeaders(
                { ...init.headers, "x-asm-client": "mobile" },
                init.headers.cookie
              ),
            }),
          eventName: ["feed", "heartbeat"],
          getCookie: () => authClient.getCookie(),
          onEvent: (event, raw) => {
            if (current.signal.aborted) {
              return;
            }
            watchdog.reset();
            if (event === "heartbeat") {
              return;
            }
            const parsed = feedChangeSchema.safeParse(raw);
            if (parsed.success) {
              for (const notify of listeners) {
                notify(parsed.data);
              }
            }
          },
          signal: controller.signal,
          url: `${getApiBaseUrl()}/api/protocols/stream?locale=${encodeURIComponent(locale)}`,
        });
      }
    };
    // A new connection announces itself to the existing coalescing read scheduler.
    const watcher = watchFeedConnectivity((value) => {
      online = value;
      sync();
    });
    const reachability = Network.addNetworkStateListener(watcher.event);
    void Network.getNetworkStateAsync()
      .then(watcher.initial)
      .catch(() => {
        // The live listener still delivers later changes.
      });
    const appState = AppState.addEventListener("change", sync);
    sync();
    connection = {
      close: () => {
        controller?.abort();
        watchdog.clear();
        closed = true;
        reachability.remove();
        appState.remove();
      },
      listeners,
    };
    connections.set(key, connection);
  }
  connection.listeners.add(listener);
  return () => {
    connection.listeners.delete(listener);
    if (connection.listeners.size === 0) {
      connection.close();
      connections.delete(key);
    }
  };
}

export function subscribeFeedReads(
  viewer: string | undefined,
  source: Parameters<typeof shouldReadFeed>[1],
  read: () => Promise<unknown>,
  locale: string,
  mode?: string,
  headLoadedAt = 0
) {
  // A queued event may fire after the connection has gone to sleep.
  // A stream announces its connection even when the opening request just
  // returned. Coalesce those hints into the first live check of that page.
  let nextEventAt = Math.min(headLoadedAt, Date.now()) + 15_000;
  const scheduler = createFeedReadScheduler(
    async () => {
      if (AppState.currentState === "active") {
        // A busy native stream can announce several unrelated posts per
        // second. Keep one pending check instead of fetching on every hint.
        nextEventAt = Date.now() + (mode === "latest" ? 6000 : 15_000);
        await read();
      }
    },
    () => Math.max(1500, nextEventAt - Date.now()),
    // Only federated inventory needs a quiet-stream safety check. Most
    // changes arrive over the shared event stream, including reconnect hints.
    mode ? 120_000 + Math.random() * 10_000 : undefined
  );
  const unsubscribe = subscribeFeedEvents(viewer, locale, (change) => {
    if (
      change.source === "connected" &&
      headLoadedAt > 0 &&
      Date.now() < nextEventAt
    ) {
      return;
    }
    if (shouldReadFeed(change, source, mode)) {
      scheduler.schedule();
    }
  });
  return () => {
    scheduler.stop();
    unsubscribe();
  };
}
