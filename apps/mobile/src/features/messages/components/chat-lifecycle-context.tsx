import { observeChatTask, runChatTask, incognitoIsActive } from "@asm/messages";
import type { ChatLifecycleSnapshot, IncognitoSession } from "@asm/messages";
import { fetch as streamingFetch } from "expo/fetch";
// oxlint-disable react/exhaustive-effect-dependencies -- Account, clear and retry revisions intentionally invalidate scoped effects even when they are not request payload fields.
import { useMemo, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import type { ApiCallOptions } from "@/features/feed/lib/feed-api";
import {
  NativeChatControlError,
  nativeChatRequest,
  nativeLifecycle,
} from "@/features/messages/lib/lifecycle-client";
import { readMessageStream } from "@/features/messages/lib/realtime";
import { purgeCachedConversation } from "@/features/messages/state/message-cache";
import { useMessagesForeground } from "@/features/messages/state/use-messages-foreground";
import { logWarn } from "@/lib/lifecycle/telemetry";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { acknowledgeNativeIncognitoIntroduction } from "../lib/incognito-introduction";
import { boundedChatRead, chatPoller } from "../lib/lifecycle-recovery";
import { stageThreadReads } from "../state/thread-opening-reads";
import type { ThreadOpeningReads } from "../state/thread-opening-reads";
import { ChatLifecycleContext } from "./chat-lifecycle-state";
import { ThreadOpening } from "./thread-opening";

export function NativeChatLifecycleBoundary({
  conversationId,
  onBack,
  children,
}: {
  conversationId: string;
  onBack: () => void;
  children: (onReady: (() => void) | undefined) => ReactNode;
}) {
  const { user } = useSessionContext();
  const userId = user?.id;
  const { theme } = useAppTheme();
  const foreground = useMessagesForeground();
  const [openingReads, setOpeningReads] = useState<ThreadOpeningReads>(null);
  const [openedHistory, setOpenedHistory] = useState<string | null>(null);
  const [options, setOptions] = useState<ApiCallOptions | null>(null);
  const [snapshot, setSnapshot] = useState<ChatLifecycleSnapshot | null>(null);
  const [lifecycleError, setLifecycleError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [contentRevision, setContentRevision] = useState(0);
  const connected = useRef(false);
  const poll = useRef<ReturnType<typeof chatPoller> | null>(null);
  const [cookieRetry, setCookieRetry] = useState(0);
  const [clock, setClock] = useState(Date.now);
  const [fetchedAt, setFetchedAt] = useState(0);
  const [offset, setOffset] = useState(0);
  const clearAt = useRef<string | null>(null);
  const snapshotRef = useRef<ChatLifecycleSnapshot | null>(null);
  const noticeHistory = useRef<{
    notices: IncognitoSession[];
    cursor: string | null;
  } | null>(null);
  useEffect(() => {
    if (!userId || !foreground) {
      return;
    }
    const controller = new AbortController();
    const start = Date.now();
    void observeChatTask(
      boundedChatRead(() => authClient.getCookie(), controller.signal),
      (cookie) => {
        if (!cookie) {
          throw new Error("Missing session");
        }
        if (!controller.signal.aborted) {
          setOptions((current) =>
            current?.cookie === cookie
              ? current
              : { apiBase: getApiBaseUrl(), baseFetch: fetch, cookie }
          );
        }
      },
      () => {
        if (!controller.signal.aborted) {
          logWarn("Chat opening failed", {
            step: "cookie",
            durationMs: Date.now() - start,
          });
          setOptions(null);
          snapshotRef.current = null;
          setOpenedHistory(null);
          setSnapshot(null);
          setLifecycleError("Couldn't load your session. Retry.");
        }
      }
    );
    return () => controller.abort();
  }, [userId, foreground, cookieRetry]);
  const refresh = useCallback(() => {
    setRevision((value) => value + 1);
    if (poll.current) {
      poll.current.refresh();
    } else {
      setLifecycleError(null);
      setCookieRetry((value) => value + 1);
    }
  }, []);
  useEffect(() => {
    if (!options || !foreground) {
      return;
    }
    const controller = new AbortController();
    let staged: ReturnType<typeof stageThreadReads> | undefined;
    const loader = chatPoller(
      async () => {
        const previous = snapshotRef.current;
        const start = Date.now();
        let step = "lifecycle";
        try {
          const access = nativeLifecycle(
            conversationId,
            options,
            controller.signal
          );
          // The lifecycle result alone decides whether ordinary history can mount.
          // Never place speculative responses in the transcript or identity stores.
          if (!previous) {
            staged?.discard();
            staged = stageThreadReads(conversationId, options);
          }
          const next = await access;
          if (controller.signal.aborted || previous !== snapshotRef.current) {
            staged?.discard();
            return;
          }
          if (!previous) {
            setOpeningReads(staged?.authorize(next) ?? null);
          } else if (
            next.activeSession ||
            next.privateDeliveryVersion ||
            next.clearedAt !== previous.clearedAt
          ) {
            staged?.discard();
          }
          if (next.clearedAt && next.clearedAt !== clearAt.current) {
            step = "purge";
            noticeHistory.current = null;
            setOpenedHistory(null);
            setSnapshot(null);
            await boundedChatRead(
              () => purgeCachedConversation(conversationId),
              controller.signal
            );
            if (controller.signal.aborted || previous !== snapshotRef.current) {
              return;
            }
            clearAt.current = next.clearedAt;
          }
          if (!controller.signal.aborted) {
            const history = noticeHistory.current;
            const merged = history
              ? {
                  ...next,
                  nextNoticeCursor: history.cursor,
                  notices: [...next.notices, ...history.notices].filter(
                    (notice, index, notices) =>
                      notices.findIndex((item) => item.id === notice.id) ===
                      index
                  ),
                }
              : next;
            snapshotRef.current = merged;
            setSnapshot(merged);
            setLifecycleError(null);
            setFetchedAt(Date.now());
            setOffset(Date.parse(next.serverNow) - Date.now());
          }
        } catch (error) {
          if (!previous) {
            staged?.discard();
          }
          if (!controller.signal.aborted && previous === snapshotRef.current) {
            const status =
              error instanceof NativeChatControlError ? error.status : 0;
            logWarn("Chat opening failed", {
              step,
              durationMs: Date.now() - start,
              status,
            });
            if (
              step === "purge" ||
              status === 401 ||
              status === 403 ||
              status === 404
            ) {
              snapshotRef.current = null;
              noticeHistory.current = null;
              setOpenedHistory(null);
              setSnapshot(null);
            }
            if (status === 401) {
              setOptions(null);
            }
            setLifecycleError(
              error instanceof Error
                ? error.message
                : "Chat controls are unavailable. Retry."
            );
          }
        }
      },
      () =>
        connected.current && !snapshotRef.current?.activeSession ? 30_000 : 5000
    );
    poll.current = loader;
    loader.refresh();
    return () => {
      poll.current = null;
      loader.stop();
      staged?.discard();
      controller.abort();
    };
  }, [conversationId, options, foreground]);
  useEffect(() => {
    if (!options || !foreground) {
      return;
    }
    const controller = new AbortController();
    void observeChatTask(
      readMessageStream({
        baseFetch: streamingFetch,
        cookie: options.cookie,
        onConnect: () => {
          connected.current = true;
        },
        onEvent: (event) => {
          if (event.kind === "keys.rotated") {
            setContentRevision((value) => value + 1);
          } else {
            refresh();
          }
        },
        onStatusChange: (status) => {
          if (status !== "live") {
            connected.current = false;
          }
        },
        signal: controller.signal,
        url: `${options.apiBase}/api/messages/conversations/${conversationId}/lifecycle/stream`,
      }),
      () => {
        // This task has no success update.
      },
      () => {
        if (!controller.signal.aborted) {
          connected.current = false;
        }
      }
    );
    return () => {
      connected.current = false;
      controller.abort();
    };
  }, [options, conversationId, foreground, refresh]);
  const activeSessionId =
    snapshot?.activeSession && !snapshot.activeSession.endedAt
      ? snapshot.activeSession.id
      : null;
  useEffect(() => {
    if (!activeSessionId || !foreground) {
      return;
    }
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [activeSessionId, foreground]);
  const mutate = useCallback(
    async (body: object) => {
      if (!options || busy) {
        return false;
      }
      setBusy(true);
      setLifecycleError(null);
      return await runChatTask(
        async () => {
          try {
            const next = await nativeChatRequest<ChatLifecycleSnapshot>(
              conversationId,
              "lifecycle",
              options,
              { body: JSON.stringify(body), method: "POST" }
            );
            if (next.clearedAt && next.clearedAt !== clearAt.current) {
              snapshotRef.current = null;
              noticeHistory.current = null;
              setOpenedHistory(null);
              setSnapshot(null);
              await boundedChatRead(() =>
                purgeCachedConversation(conversationId)
              );
              clearAt.current = next.clearedAt;
            }
            snapshotRef.current = next;
            setSnapshot(next);
            setFetchedAt(Date.now());
            setOffset(Date.parse(next.serverNow) - Date.now());
            refresh();
            if ("action" in body && body.action === "clear") {
              onBack();
            }
            return true;
          } catch (error) {
            setLifecycleError(
              error instanceof Error
                ? error.message
                : "This action couldn't be completed. Retry."
            );
            refresh();
            return false;
          }
        },
        () => {
          setBusy(false);
        }
      );
    },
    [options, busy, conversationId, onBack, refresh]
  );
  const loadEarlierNotices = useCallback(async () => {
    const { current } = snapshotRef;
    if (!current?.nextNoticeCursor || !options || busy) {
      return;
    }
    setBusy(true);
    return await runChatTask(
      async () => {
        try {
          const page = await nativeLifecycle(
            conversationId,
            options,
            undefined,
            current.nextNoticeCursor ?? undefined
          );
          if (snapshotRef.current !== current) {
            return;
          }
          const next = {
            ...current,
            nextNoticeCursor: page.nextNoticeCursor,
            notices: [...current.notices, ...page.notices].slice(-220),
          };
          noticeHistory.current = {
            cursor: page.nextNoticeCursor,
            notices: next.notices.slice(-200),
          };
          snapshotRef.current = next;
          setSnapshot(next);
        } catch {
          setLifecycleError(
            "Earlier session notices couldn't be loaded. Retry."
          );
        }
      },
      () => {
        setBusy(false);
      }
    );
  }, [options, busy, conversationId]);
  const active =
    snapshot?.activeSession && incognitoIsActive(snapshot.activeSession)
      ? snapshot.activeSession
      : null;
  const requestIncognito = useCallback(() => {
    if (!userId || busy) {
      return;
    }
    void observeChatTask(acknowledgeNativeIncognitoIntroduction(userId), () => {
      void mutate({ action: "start-incognito", actionId: crypto.randomUUID() });
    });
  }, [userId, busy, mutate]);
  const introSessionId = active?.id;
  useEffect(() => {
    if (introSessionId && userId) {
      void acknowledgeNativeIncognitoIntroduction(userId);
    }
  }, [introSessionId, userId]);
  const fresh = foreground && clock - fetchedAt < 7000;
  const lifecycleContextValue = useMemo(
    () => ({
      busy,
      contentRevision,
      error: lifecycleError,
      fresh,
      fetchedAt,
      loadEarlierNotices,
      mutate,
      options,
      openingReads,
      refresh,
      requestIncognito,
      revision,
      serverOffset: offset,
      snapshot,
    }),
    [
      busy,
      contentRevision,
      fresh,
      fetchedAt,
      offset,
      lifecycleError,
      loadEarlierNotices,
      mutate,
      options,
      openingReads,
      refresh,
      revision,
      snapshot,
      requestIncognito,
    ]
  );
  const history = snapshot?.clearedAt ?? "normal-history";
  const markReady = useCallback(() => setOpenedHistory(history), [history]);
  const authorized = Boolean(snapshot && options);
  const opening = authorized ? openedHistory !== history : !lifecycleError;

  return (
    <ChatLifecycleContext.Provider value={lifecycleContextValue}>
      <View style={{ flex: 1, backgroundColor: theme.containerBg }}>
        {opening ? <ThreadOpening onBack={onBack} /> : null}
        {authorized ? (
          <View
            key={history}
            style={{ flex: 1, display: opening ? "none" : "flex" }}
          >
            {children(opening ? markReady : undefined)}
          </View>
        ) : null}
        {!authorized && lifecycleError ? (
          <View className="flex-1 items-center justify-center gap-3 p-6">
            <Text style={{ color: theme.inputText }}>{lifecycleError}</Text>
            <Pressable accessibilityRole="button" onPress={refresh}>
              <Text style={{ color: theme.inputText }}>Retry</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </ChatLifecycleContext.Provider>
  );
}
