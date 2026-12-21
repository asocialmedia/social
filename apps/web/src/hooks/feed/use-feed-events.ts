"use client";

import { createFeedWatchdog, feedChangeSchema } from "@asm/protocols/discovery";
import type { FeedChange } from "@asm/protocols/discovery";
import { useEffect, useRef } from "react";

import { useSession } from "@/app/(main)/session-provider";

import { useDiscoveryLocale } from "./use-discovery-locale";

const connections = new Map<
  string,
  { listeners: Set<(change: FeedChange) => void>; close: () => void }
>();

function subscribeFeedEvents(
  locale: string,
  viewer: string,
  listener: (change: FeedChange) => void
) {
  const key = `${locale}:${viewer}`;
  let connection = connections.get(key);
  if (!connection) {
    const listeners = new Set<(change: FeedChange) => void>();
    let stream: EventSource | undefined;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    let backoff = 1000;
    const watchdog = createFeedWatchdog(() => {
      stream?.close();
      stream = undefined;
      sync();
    });
    const sync = () => {
      if (document.visibilityState === "hidden" || !window.navigator.onLine) {
        clearTimeout(reconnect);
        watchdog.clear();
        stream?.close();
        stream = undefined;
      } else if (!stream) {
        clearTimeout(reconnect);
        const current = new EventSource(
          `/api/protocols/stream?${new URLSearchParams({ locale })}`
        );
        stream = current;
        watchdog.reset();
        current.addEventListener("heartbeat", () => {
          if (stream === current) {
            watchdog.reset();
          }
        });
        current.addEventListener("open", () => {
          backoff = 1000;
        });
        current.addEventListener("error", () => {
          // EventSource retries broken connections itself, but stops on a terminal HTTP error.
          if (stream !== current || current.readyState !== EventSource.CLOSED) {
            return;
          }
          watchdog.clear();
          stream = undefined;
          reconnect = setTimeout(sync, backoff);
          backoff = Math.min(60_000, backoff * 2);
        });
        current.addEventListener("feed", (event: MessageEvent<string>) => {
          if (stream !== current) {
            return;
          }
          watchdog.reset();
          try {
            const change = feedChangeSchema.safeParse(JSON.parse(event.data));
            if (change.success) {
              for (const notify of listeners) {
                notify(change.data);
              }
            }
          } catch {
            // Invalid frames never trigger reads.
          }
        });
      }
    };
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    sync();
    connection = {
      close: () => {
        watchdog.clear();
        clearTimeout(reconnect);
        window.removeEventListener("online", sync);
        window.removeEventListener("offline", sync);
        stream?.close();
        stream = undefined;
        document.removeEventListener("visibilitychange", sync);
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

export function useFeedEvents(
  enabled: boolean,
  onEvent: (change: FeedChange) => void
) {
  const { user } = useSession();
  const { locale, ready } = useDiscoveryLocale();
  const viewer = user?.id ?? "guest";
  const callback = useRef(onEvent);
  useEffect(() => {
    callback.current = onEvent;
  }, [onEvent]);
  useEffect(() => {
    if (enabled && ready) {
      return subscribeFeedEvents(locale, viewer, (change) =>
        callback.current(change)
      );
    }
  }, [enabled, locale, ready, viewer]);
}
