import {
  LIFECYCLE_CAPABILITY,
  applyChangesBeforeCursorCommit,
  readMessageChangeCursor,
  replayDurableMessageChanges,
} from "@asm/messages";
import { fetch as streamingFetch } from "expo/fetch";
// The React bindings for the messages realtime streams and the polling that backs
// them up.
//
// THREE SOURCES, MATCHING WEB:
// 1. `/api/messages/conversations/:id/stream` for the open thread. Carries the
//    message rows, the read/delivered watermarks, typing and key rotations.
// 2. `/api/messages/events` for the conversation list. Only says "something
//    happened in this conversation", which is enough to refetch.
// 3. A poll on each, because a phone loses its socket in a tunnel and a backgrounded
//    app has its timers throttled. The stream is for latency; the poll is for
//    correctness.
//
// The streams pause when the app is backgrounded. On native that is not an
// optimisation: iOS suspends the app and Android throttles timers, so a socket held
// open in the background would reconnect on wake with a large gap. Pausing and
// reconciling on resume is both cheaper and more honest than pretending to be live.
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { reconcileAnchoredWindow } from "@/features/messages/lib/anchored-window";
import {
  planChangeReplay,
  replayCursorStorage,
} from "@/features/messages/lib/change-replay-plan";
import { changedMessageIds } from "@/features/messages/lib/changed-message-ids";
import {
  ackMessageDelivered,
  fetchConversationDetail,
  fetchConversationList,
  fetchMessageReactions,
  fetchConversationChangesPage,
  fetchMessages,
  hydrateSearchHits,
} from "@/features/messages/lib/client";
import { messageDecryptor } from "@/features/messages/lib/decryptor";
import type { DecryptItem } from "@/features/messages/lib/decryptor";
import { DeliveryAcknowledger } from "@/features/messages/lib/delivery-acknowledger";
import { peerWatermarks } from "@/features/messages/lib/message-receipts";
import { messageReadRetryDelay } from "@/features/messages/lib/read-retry";
import { readMessageStream } from "@/features/messages/lib/realtime";
import type { MessageStreamEvent } from "@/features/messages/lib/realtime";
import { senderRatchet } from "@/features/messages/lib/sender-ratchet";
import type { MessageData } from "@/features/messages/lib/types";
import { conversationListStore } from "@/features/messages/state/conversation-list-store";
import type { ConversationListSnapshot } from "@/features/messages/state/conversation-list-store";
import {
  MESSAGE_PAGE_SIZE,
  transcriptStore,
} from "@/features/messages/state/transcript-store";
import type { TranscriptSnapshot } from "@/features/messages/state/transcript-store";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useConnectivity } from "@/lib/network/connectivity";

import { hydrateMessageCache } from "./message-cache";
import { useMessagesIdentity } from "./message-identity";
import { unreadMessageStore } from "./unread-message-store";
import { useMessagesForeground } from "./use-messages-foreground";
import { invalidateViewOnceReceipt } from "./use-view-once-receipt";

export { type MessagePageAxis } from "@/features/messages/lib/client";
export { peerOf } from "@/features/messages/state/conversation-list-store";

// How often the transcript reconciles while the stream is believed to be live.
// Generous: the stream does the real work, this only covers a silently dead socket.
const TRANSCRIPT_POLL_MS = 60_000;
const LIST_POLL_MS = 30_000;

export interface MessagesApiContext {
  apiBase: string;
  cookie: string | null;
}

function useMessagesApiContext(): MessagesApiContext {
  const { user } = useSessionContext();
  const [cookie, setCookie] = useState<string | null>(null);
  const apiBase = getApiBaseUrl();

  // The session cookie lives in SecureStore, so it is read asynchronously and every
  // caller below waits for it rather than firing unauthenticated requests.
  useEffect(() => {
    if (!user?.id) {
      // oxlint-disable-next-line react/set-state-in-effect -- signing out has to clear the credential the pollers below are holding
      setCookie(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const value = await authClient.getCookie();
      if (!cancelled) {
        // oxlint-disable-next-line react/set-state-in-effect -- reading a stored credential is an external system; its value cannot be derived during render
        setCookie(value ?? null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  return { apiBase, cookie };
}

// ---- conversation list --------------------------------------------------------

export function useConversationList(): ConversationListSnapshot & {
  refreshManually: () => void;
  refresh: () => void;
  loadMore: () => void;
  loadingMore: boolean;
} {
  const { user } = useSessionContext();
  const { apiBase, cookie } = useMessagesApiContext();
  const { identity } = useMessagesIdentity();
  const identityKey = identity?.publicKey ?? null;
  const foreground = useMessagesForeground();
  const offline = useConnectivity((s) => s.offline);
  const [nonce, setNonce] = useState(0);
  const loadedNonce = useRef(0);
  const paging = useRef(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const snapshot = useSyncExternalStore(
    conversationListStore.subscribe,
    conversationListStore.getSnapshot,
    conversationListStore.getSnapshot
  );

  const refresh = useCallback(() => {
    setNonce((value) => value + 1);
  }, []);

  const userId = user?.id ?? null;

  // oxlint-disable-next-line react/set-state-in-effect -- the list is an external system; a poll that lands mid-render has to be written to state
  useEffect(() => {
    if (!userId || !cookie || !foreground) {
      return;
    }
    let cancelled = false;
    const options = { apiBase, baseFetch: fetch, cookie };

    const load = async () => {
      try {
        if (identityKey) {
          await hydrateMessageCache(apiBase, userId, identityKey);
        }
        if (cancelled || offline) {
          return;
        }
        if (
          !conversationListStore.getSnapshot().refreshing &&
          loadedNonce.current === nonce &&
          Date.now() - conversationListStore.getUpdatedAt() < LIST_POLL_MS
        ) {
          return;
        }
        loadedNonce.current = nonce;
        const response = await fetchConversationList(options);
        if (!cancelled) {
          const previous = conversationListStore
            .getSnapshot()
            .rows.flatMap((row) => (row.lastMessage ? [row.lastMessage] : []));
          const incoming = response.items.flatMap((row) =>
            row.lastMessage ? [row.lastMessage] : []
          );
          for (const id of changedMessageIds(previous, incoming)) {
            messageDecryptor.invalidate(id);
          }
          conversationListStore.replaceAll(response, userId, Date.now(), true);
        }
      } catch (error) {
        if (cancelled) {
          return;
        }
        // A failed poll leaves the previous rows on screen. Blanking the list on a
        // dropped request would make the app look like it lost the user's messages.
        conversationListStore.setSnapshot({
          error: error instanceof Error ? error.message : null,
          loading: false,
          refreshing: false,
        });
      }
    };

    void load();
    const timer = setInterval(() => {
      refresh();
    }, LIST_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `nonce` IS the reload channel; bumping it re-runs this poll, which is why it is a dependency
  }, [
    offline,
    apiBase,
    cookie,
    foreground,
    nonce,
    userId,
    refresh,
    identityKey,
  ]);

  useEffect(() => {
    if (!foreground) {
      return;
    }
    return unreadMessageStore.subscribeActivity(refresh);
  }, [foreground, refresh]);

  const loadMore = useCallback(() => {
    const current = conversationListStore.getSnapshot();
    if (
      !cookie ||
      !userId ||
      !foreground ||
      !current.nextCursor ||
      paging.current
    ) {
      return;
    }
    paging.current = true;
    setLoadingMore(true);
    const load = async () => {
      try {
        const page = await fetchConversationList(
          { apiBase, cookie },
          current.nextCursor ?? undefined
        );
        if (
          conversationListStore.getSnapshot().rows[0]?.mineUserId === userId
        ) {
          conversationListStore.appendOlder(page, userId);
        }
      } catch {
        conversationListStore.setSnapshot({
          error: "Couldn't load more conversations.",
        });
      }
      paging.current = false;
      setLoadingMore(false);
    };
    void load();
  }, [apiBase, cookie, foreground, userId]);
  const refreshManually = useCallback(() => {
    if (
      !foreground ||
      !userId ||
      !cookie ||
      conversationListStore.getSnapshot().refreshing
    ) {
      return;
    }
    conversationListStore.setSnapshot({ refreshing: true });
    refresh();
  }, [foreground, userId, cookie, refresh]);
  return { ...snapshot, loadMore, loadingMore, refresh, refreshManually };
}

export { useUnreadMessageCount } from "./use-unread-message-count";

// ---- transcript ---------------------------------------------------------------

export interface TranscriptBinding {
  snapshot: TranscriptSnapshot;
  detailRevision: number;
  /** Loads the newest page. Safe to call repeatedly. */
  loadAround: (messageId: string) => Promise<void>;
  loadNewest: () => void;
  loadOlder: () => void;
  /** Asks the stream for a reconcile. */
  refresh: () => void;
}

export function useTranscript(
  conversationId: string,
  enabled = true
): TranscriptBinding {
  const { invalidateKeys, identity } = useMessagesIdentity();
  const identityKey = identity?.publicKey ?? null;
  const { user } = useSessionContext();
  const { apiBase, cookie } = useMessagesApiContext();
  const userId = user?.id ?? null;
  const appForeground = useMessagesForeground();
  const foreground = appForeground && enabled;
  const offline = useConnectivity((s) => s.offline);
  const [nonce, setNonce] = useState(0);
  const [detailRevision, setDetailRevision] = useState(0);
  const [reload, setReload] = useState(0);
  const newestFetching = useRef(false);
  const anchored = useRef(false);
  const anchorId = useRef<string | null>(null);
  const windowGeneration = useRef(0);
  const replaceNewest = useRef(false);
  const catchUpPending = useRef(false);
  const newestRetries = useRef(0);
  const loadedRequest = useRef("");

  const snapshot = useSyncExternalStore(
    useCallback(
      (listener: () => void) => transcriptStore.subscribe(listener),
      []
    ),
    useCallback(
      () => transcriptStore.getSnapshot(conversationId),
      [conversationId]
    ),
    useCallback(
      () => transcriptStore.getServerSnapshot(conversationId),
      [conversationId]
    )
  );

  const refresh = useCallback(() => {
    setNonce((value) => value + 1);
  }, []);

  const loadNewest = useCallback(() => {
    windowGeneration.current += 1;
    replaceNewest.current = anchored.current;
    anchored.current = false;
    setReload((value) => value + 1);
  }, []);

  const loadOlder = useCallback(() => {
    if (!userId || !cookie || !foreground || !identityKey) {
      return;
    }
    const current = transcriptStore.getSnapshot(conversationId);
    if (current.loadingOlder || !current.hasMoreOlder) {
      return;
    }
    const oldest = current.messages.at(0);
    if (!oldest) {
      return;
    }
    transcriptStore.loadingOlder(conversationId);
    const fetchOlderPage = async () => {
      try {
        const page = await fetchMessages(
          conversationId,
          { cursor: oldest.id, kind: "older" },
          { apiBase, baseFetch: fetch, cookie },
          MESSAGE_PAGE_SIZE
        );
        for (const id of changedMessageIds(
          transcriptStore.getSnapshot(conversationId).messages,
          page.messages
        )) {
          messageDecryptor.invalidate(id);
        }
        transcriptStore.prependOlder(conversationId, page);
      } catch {
        // A failed page leaves what is loaded intact; the next pull retries the
        // same cursor.
        transcriptStore.setError(
          conversationId,
          "Couldn't load older messages."
        );
      }
    };
    void fetchOlderPage();
  }, [apiBase, conversationId, cookie, foreground, identityKey, userId]);

  // The newest page. Reruns on `reload` (a send forced a reconcile) and on `nonce`
  // (a stream reconnect said we might have missed something).
  useEffect(() => {
    if (!userId || !cookie || !foreground || !identityKey) {
      return;
    }
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    if (anchored.current) {
      return;
    }
    newestFetching.current = true;
    transcriptStore.setSnapshotLoading(conversationId, true);
    const finishNewestRequest = () => {
      if (cancelled) {
        return;
      }
      newestFetching.current = false;
      if (catchUpPending.current) {
        catchUpPending.current = false;
        setNonce((value) => value + 1);
      }
    };
    const fetchNewestPage = async () => {
      try {
        await hydrateMessageCache(apiBase, userId, identityKey);
        if (cancelled) {
          return;
        }
        if (offline) {
          transcriptStore.setSnapshotLoading(conversationId, false);
          finishNewestRequest();
          return;
        }
        const request = `${nonce}:${reload}`;
        const currentUpdatedAt = transcriptStore.getUpdatedAt(conversationId);
        if (
          (loadedRequest.current === "" || loadedRequest.current === request) &&
          Date.now() - currentUpdatedAt < 30_000
        ) {
          finishNewestRequest();
          return;
        }
        loadedRequest.current = request;
        const page = await fetchMessages(
          conversationId,
          undefined,
          { apiBase, baseFetch: fetch, cookie },
          MESSAGE_PAGE_SIZE
        );
        if (cancelled) {
          return;
        }
        for (const id of changedMessageIds(
          transcriptStore.getSnapshot(conversationId).messages,
          page.messages
        )) {
          messageDecryptor.invalidate(id);
        }
        if (anchored.current) {
          finishNewestRequest();
          return;
        }
        if (replaceNewest.current) {
          transcriptStore.replaceWindow(conversationId, page);
          replaceNewest.current = false;
        } else {
          transcriptStore.setPages(conversationId, page);
        }
        // Seed the read/delivered watermarks from the detail call, so a receipt
        // drawn before the first stream event is still correct.
        const detail = await fetchConversationDetail(conversationId, {
          apiBase,
          baseFetch: fetch,
          cookie,
        });
        if (cancelled) {
          return;
        }
        transcriptStore.setPeerWatermarks(
          conversationId,
          peerWatermarks(detail.conversation.members, userId)
        );
        const mine = detail.conversation.members.find(
          (member) => member.userId === userId
        );
        transcriptStore.setMyLastReadAt(
          conversationId,
          mine?.lastReadAt ?? null
        );
        newestRetries.current = 0;
      } catch (error: unknown) {
        if (cancelled) {
          return;
        }
        transcriptStore.setError(
          conversationId,
          error instanceof Error ? error.message : "Couldn't load messages."
        );
        const delay = messageReadRetryDelay(error, newestRetries.current);
        if (delay !== null) {
          newestRetries.current += 1;
          retryTimer = setTimeout(() => {
            setNonce((value) => value + 1);
          }, delay);
        }
      }
      finishNewestRequest();
    };
    void fetchNewestPage();
    return () => {
      cancelled = true;
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
      }
    };
    // `nonce` and `reload` are the reload channel, bumped by a stream reconnect or by
    // a send that needs reconciling. The body never reads them, but the effect has to
    // re-run when they change, which is the entire reason they exist.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- see above
  }, [
    apiBase,
    conversationId,
    cookie,
    foreground,
    identityKey,
    offline,
    nonce,
    reload,
    userId,
  ]);

  // Receipt of ciphertext is independent of whether the reader is at the live end.
  useEffect(() => {
    if (!userId || !cookie || !foreground) {
      return;
    }
    const delivery = new DeliveryAcknowledger((id, messageId) =>
      ackMessageDelivered(id, messageId, { apiBase, cookie })
    );
    const acknowledgeNewest = () => {
      const { messages } = transcriptStore.getSnapshot(conversationId);
      let newest: MessageData | undefined;
      for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index];
        if (message?.senderId !== userId) {
          newest = message;
          break;
        }
      }
      if (newest) {
        void delivery.receive(conversationId, newest, userId);
      }
    };
    const unsubscribe = transcriptStore.subscribe(acknowledgeNewest);
    acknowledgeNewest();
    return unsubscribe;
  }, [apiBase, conversationId, cookie, foreground, userId]);

  const readAround = useCallback(
    async (messageId: string, replaySignal?: AbortSignal) => {
      if (!cookie) {
        throw new Error("Messages aren't connected yet");
      }
      windowGeneration.current += 1;
      const generation = windowGeneration.current;
      // Snapshot the row ids as they stand at issue time. A live arrival
      // that lands while the anchored read is in flight must survive the
      // install, so the write reconciles instead of blindly replacing.
      const issuedIds = new Set(
        transcriptStore
          .getSnapshot(conversationId)
          .messages.map((row) => row.id)
      );
      anchorId.current = messageId;
      anchored.current = true;
      try {
        const page = await fetchMessages(
          conversationId,
          { kind: "around", messageId },
          { apiBase, cookie },
          MESSAGE_PAGE_SIZE
        );
        if (!replaySignal?.aborted && windowGeneration.current === generation) {
          transcriptStore.replaceWindow(
            conversationId,
            reconcileAnchoredWindow({
              // Older windows keep arrivals in the live-tail summary; only a
              // tail window folds them in.
              carryArrivals: page.nextCursor === null,
              currentPages: transcriptStore.getPages(conversationId),
              fetched: page,
              issuedIds,
            })
          );
          return true;
        }
        return false;
      } catch (caughtError) {
        if (!replaySignal && windowGeneration.current === generation) {
          anchored.current = false;
        }
        throw caughtError;
      }
    },
    [apiBase, conversationId, cookie]
  );

  // The per-conversation stream.
  useEffect(() => {
    if (!userId || !cookie || !foreground || !identityKey) {
      return;
    }
    const controller = new AbortController();
    const reactionReads = new Map<string, number>();

    const handleEvent = (event: MessageStreamEvent) => {
      if (event.conversationId !== conversationId) {
        return;
      }
      switch (event.kind) {
        case "message.created": {
          const message = event.message as MessageData | undefined;
          if (!message?.id) {
            return;
          }
          // An anchored window that already reaches the live tail can take the
          // arrival as is; one that ends in history cannot without a gap, so
          // the arrival is flagged and the latest-messages control appears
          // instead of the message vanishing until the next poll.
          if (
            !anchored.current ||
            !transcriptStore.getSnapshot(conversationId).hasMoreNewer
          ) {
            transcriptStore.appendMessage(conversationId, message);
          } else {
            transcriptStore.markNewerAvailable(conversationId);
          }
          if (message.senderId === userId) {
            // A send from this account (this device or another) moves the
            // next index this device may use.
            senderRatchet.observe(conversationId, message.ratchetIndex);
            // Our own message: the thread marks read immediately.
            transcriptStore.setPeerTyping(conversationId, false);
            return;
          }
          transcriptStore.setPeerTyping(conversationId, false);
          return;
        }
        case "message.deleted": {
          const message = event.message as MessageData | undefined;
          if (!message?.id) {
            return;
          }
          transcriptStore.applyMessageDeleted(
            conversationId,
            message.id,
            new Date()
          );
          return;
        }
        case "message.edited": {
          const message = event.message as MessageData | undefined;
          if (!message?.id) {
            return;
          }
          const previous = transcriptStore
            .getSnapshot(conversationId)
            .messages.find((row) => row.id === message.id);
          transcriptStore.applyMessageEdit(conversationId, message);
          // The ciphertext changed but the ratchet index did not, so the cached
          // plaintext is stale. Without this the bubble keeps showing the old text
          // until the row is scrolled away and back.
          if (previous && previous.ciphertext !== message.ciphertext) {
            messageDecryptor.invalidate(message.id);
          }
          return;
        }
        case "conversation.read": {
          const row = conversationListStore
            .getSnapshot()
            .rows.find((item) => item.conversation.id === conversationId);
          if (row?.conversation.type !== "DM") {
            setNonce((value) => value + 1);
            return;
          }
          if (event.userId === userId) {
            return;
          }
          transcriptStore.advancePeerWatermark(conversationId, {
            readAt: event.readAt ?? null,
          });
          return;
        }
        case "conversation.delivered": {
          const row = conversationListStore
            .getSnapshot()
            .rows.find((item) => item.conversation.id === conversationId);
          if (row?.conversation.type !== "DM") {
            setNonce((value) => value + 1);
            return;
          }
          if (event.userId === userId) {
            return;
          }
          transcriptStore.advancePeerWatermark(conversationId, {
            deliveredAt: event.deliveredAt ?? null,
          });
          return;
        }
        case "typing.started": {
          if (event.userId === userId) {
            return;
          }
          transcriptStore.setPeerTyping(conversationId, true);
          return;
        }
        case "media.viewOnce.seen": {
          if (event.mediaId) {
            invalidateViewOnceReceipt(
              userId ?? "",
              conversationId,
              event.mediaId
            );
          }
          return;
        }
        case "message.reacted": {
          if (!event.messageId) {
            return;
          }
          const { messageId } = event;
          // Two quick reactions start two reads that can settle out of order;
          // only the newest read for a message may write its summary.
          const generation = (reactionReads.get(messageId) ?? 0) + 1;
          reactionReads.set(messageId, generation);
          void (async () => {
            try {
              const reactions = await fetchMessageReactions(
                conversationId,
                messageId,
                {
                  apiBase,
                  baseFetch: fetch,
                  cookie,
                },
                event.sessionId,
                controller.signal
              );
              if (
                controller.signal.aborted ||
                reactionReads.get(messageId) !== generation
              ) {
                return;
              }
              transcriptStore.applyMessageReactions(
                conversationId,
                messageId,
                reactions
              );
            } catch {
              // A later transcript read reconciles a missed reaction frame.
            }
          })();
          return;
        }
        case "den.membership.changed":
        case "keys.rotated": {
          setDetailRevision((value) => value + 1);
          unreadMessageStore.notifyActivity();
          // A rotation invalidates every cached root for this conversation, so the
          // next fetch resolves the newest wraps rather than reading superseded ones.
          invalidateKeys(conversationId);
          messageDecryptor.clearKeys(conversationId);
          messageDecryptor.clearErrors(conversationId);
          setNonce((value) => value + 1);
          break;
        }
        default: {
          break;
        }
      }
    };

    const callOptions = { apiBase, baseFetch: fetch, cookie };
    const replayChanges = async () => {
      const { signal } = controller;
      const previous = readMessageChangeCursor(
        replayCursorStorage,
        userId,
        conversationId
      );
      try {
        const replay = await replayDurableMessageChanges({
          cursor: previous,
          fetchPage: (cursor, requestSignal) =>
            fetchConversationChangesPage(
              conversationId,
              cursor,
              callOptions,
              requestSignal
            ),
          signal,
        });
        await applyChangesBeforeCursorCommit({
          apply: async () => {
            // The first connect only learns where the log stands; the window
            // it would reconcile was just loaded fresh.
            if (previous === undefined) {
              return true;
            }
            const loaded = transcriptStore.getSnapshot(conversationId).messages;
            const plan = planChangeReplay(
              replay.changes,
              replay.resetRequired,
              new Set(loaded.map((row) => row.id))
            );
            if (plan.reset) {
              for (const row of loaded) {
                messageDecryptor.invalidate(row.id);
              }
              if (anchored.current && anchorId.current) {
                return readAround(anchorId.current, signal);
              }
              replaceNewest.current = true;
              setNonce((value) => value + 1);
              return true;
            }
            for (const id of plan.deleteIds) {
              transcriptStore.applyMessageDeleted(
                conversationId,
                id,
                new Date()
              );
            }
            if (plan.removeIds.length > 0) {
              transcriptStore.removeMessages(
                conversationId,
                new Set(plan.removeIds)
              );
            }
            for (let start = 0; start < plan.refetch.length; start += 20) {
              // oxlint-disable-next-line no-await-in-loop -- the batch route takes at most 20 rows, sent one batch at a time
              const batch = await hydrateSearchHits(
                conversationId,
                plan.refetch.slice(start, start + 20),
                callOptions,
                signal
              );
              if (signal.aborted) {
                return false;
              }
              const current = new Map(
                transcriptStore
                  .getSnapshot(conversationId)
                  .messages.map((row) => [row.id, row])
              );
              for (const message of batch.messages) {
                const before = current.get(message.id);
                transcriptStore.applyMessageEdit(conversationId, message);
                if (before && before.ciphertext !== message.ciphertext) {
                  messageDecryptor.invalidate(message.id);
                }
              }
              if (batch.unavailableIds.length > 0) {
                transcriptStore.removeMessages(
                  conversationId,
                  new Set(batch.unavailableIds)
                );
              }
            }
            return true;
          },
          conversationId,
          cursor: replay.cursor,
          signal,
          storage: replayCursorStorage,
          userId,
        });
      } catch {
        // The poll and the next reconnect reconcile; a failed replay leaves
        // the stored cursor where it was, so nothing is skipped.
      }
    };

    void (async () => {
      await hydrateMessageCache(apiBase, userId, identityKey);
      if (controller.signal.aborted) {
        return;
      }
      await readMessageStream({
        baseFetch: streamingFetch,
        cookie,
        onMembershipEnded: () => {
          setDetailRevision((value) => value + 1);
          unreadMessageStore.notifyActivity();
          void replayChanges().finally(() => setNonce((value) => value + 1));
        },
        onConnect: () => {
          // Edits, deletes, hides and reactions on older loaded rows during
          // the gap come from the durable change log, not the newest page.
          void replayChanges();
          // Subscribe before catch-up so a fresh cache cannot hide an arrival during background/blur.
          // An older in-flight read must settle before this post-subscription read begins.
          if (newestFetching.current) {
            catchUpPending.current = true;
          } else {
            setNonce((value) => value + 1);
          }
        },
        onEvent: (event) => {
          if (event.kind === "den.membership.changed") {
            void replayChanges();
          }
          handleEvent(event);
        },
        onUnauthorized: () => {
          void authClient.signOut();
        },
        signal: controller.signal,
        url: `${apiBase}/api/messages/conversations/${conversationId}/stream?capability=${LIFECYCLE_CAPABILITY}`,
      });
    })();

    // The correctness backstop behind the stream.
    const poll = setInterval(() => {
      setNonce((value) => value + 1);
    }, TRANSCRIPT_POLL_MS);

    return () => {
      clearInterval(poll);
      controller.abort();
    };
  }, [
    apiBase,
    conversationId,
    cookie,
    foreground,
    identityKey,
    invalidateKeys,
    readAround,
    userId,
  ]);

  const loadAround = useCallback(
    async (messageId: string) => {
      await readAround(messageId);
    },
    [readAround]
  );
  return {
    detailRevision,
    loadAround,
    loadNewest,
    loadOlder,
    refresh,
    snapshot,
  };
}

// Requests the decrypt items for a set of visible rows and returns the decrypted
// payloads for them. Subscribed to the decryptor rather than polled, so a row fills
// in the instant its plaintext lands.
export function useDecryptedRows(
  items: DecryptItem[],
  getBaseKeys: (conversationId: string) => Promise<Uint8Array[]>
): ReadonlyMap<string, ReturnType<typeof messageDecryptor.get>> {
  useEffect(() => {
    if (items.length > 0) {
      messageDecryptor.request(items, { getBaseKeys });
    }
  }, [getBaseKeys, items]);

  // The version counter is the notification channel: the decryptor bumps it on
  // every flush, and this re-renders the consumer.
  const version = useSyncExternalStore(
    messageDecryptor.subscribe,
    messageDecryptor.getVersion,
    messageDecryptor.getVersion
  );
  const result = new Map<string, ReturnType<typeof messageDecryptor.get>>();
  if (version >= 0) {
    for (const item of items) {
      result.set(item.message.id, messageDecryptor.get(item.message.id));
    }
  }
  return result;
}
