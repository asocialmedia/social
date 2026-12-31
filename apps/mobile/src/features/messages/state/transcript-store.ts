// Per-conversation transcript cache: the paging, the folding of realtime events,
// and the read/delivered bookkeeping. This app has no React Query, so server data
// lives in a hand-rolled store read through `useSyncExternalStore`, which is the
// pattern the feed and profile caches already use.
//
// The store is deliberately dumb about crypto: it holds ciphertext rows and knows
// nothing about keys. Decryption is the decryptor's job, and the UI reads the two
// together. That split is what lets a thread render its skeleton instantly and fill
// in plaintext as rows land, instead of blocking on a key derivation per row.

import { BubbleEntranceRegistry } from "@asm/messages";
import type { MessageReactionSummary } from "@asm/messages";

import {
  appendMessageToLastPage,
  markMessagesDeletedInPages,
  removeMessagesFromPages,
  updateMessageInPages,
} from "@/features/messages/lib/client";
import {
  HistoryThrottledError,
  isHistoryNetworkError,
  isHistoryServerError,
  isHistoryThrottled,
  isHistoryUnauthorized,
} from "@/features/messages/lib/history-throttle";
import { ConversationReceipts } from "@/features/messages/lib/message-receipts";
import type { PeerWatermarks } from "@/features/messages/lib/message-receipts";
import { shouldReplaceMessageRevision } from "@/features/messages/lib/message-revision";
import type {
  MessageConversationData,
  MessageData,
  MessagePage,
} from "@/features/messages/lib/types";
import { firstUnreadMessageId } from "@/features/messages/lib/unread-marker";
import { orderedCopy } from "@/lib/format/ordered-copy";

// How many rows one page holds. Matches the server's own default so a page is a
// full screen and a bit, and a user paging history pays a request roughly once per
// two screens.
export const MESSAGE_PAGE_SIZE = 30;

export interface TranscriptSnapshot {
  /** Oldest-first, flattened across pages. */
  messages: MessageData[];
  error: string | null;
  hasMoreOlder: boolean;
  hasMoreNewer: boolean;
  loading: boolean;
  loadingOlder: boolean;
  /** True until the first page has landed at least once. */
  initialLoaded: boolean;
  myLastReadAt: string | null;
  peerWatermarks: PeerWatermarks;
  /** The peer's typing state, cleared by a timer rather than by the server. */
  peerTyping: boolean;
}

const EMPTY_SNAPSHOT: TranscriptSnapshot = {
  error: null,
  hasMoreNewer: false,
  hasMoreOlder: false,
  initialLoaded: false,
  loading: true,
  loadingOlder: false,
  messages: [],
  myLastReadAt: null,
  peerTyping: false,
  peerWatermarks: { deliveredAt: null, readAt: null },
};

interface TranscriptEntry {
  updatedAt: number;
  pages: MessagePage[];
  peerTypingTimer: ReturnType<typeof setTimeout> | null;
  snapshot: TranscriptSnapshot;
  version: number;
}

export class TranscriptStore {
  #clearRevision = 0;
  #sessionRevision = 0;
  readonly #clearedAt = new Map<string, number>();
  readonly #entries = new Map<string, TranscriptEntry>();
  readonly #receipts = new Map<string, ConversationReceipts>();
  readonly #entrances = new Map<string, BubbleEntranceRegistry>();
  readonly #listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  getVersion = (): number => {
    let total = 0;
    for (const entry of this.#entries.values()) {
      total += entry.version;
    }
    return total;
  };

  getSnapshot = (conversationId: string): TranscriptSnapshot =>
    this.#entries.get(conversationId)?.snapshot ?? EMPTY_SNAPSHOT;

  getEntrances(conversationId: string): BubbleEntranceRegistry {
    let entrances = this.#entrances.get(conversationId);
    if (!entrances) {
      entrances = new BubbleEntranceRegistry();
      this.#entrances.set(conversationId, entrances);
    }
    return entrances;
  }

  getUpdatedAt = (conversationId: string): number =>
    this.#entries.get(conversationId)?.updatedAt ?? 0;

  exportCiphertextPages(): Record<
    string,
    { fetchedAt: number; page: MessagePage }
  > {
    return Object.fromEntries(
      [...this.#entries].slice(-20).flatMap(([id, entry]) => {
        if (!entry.snapshot.initialLoaded) {
          return [];
        }
        const messages = entry.snapshot.messages
          .filter((message) => !message.expiresAt)
          .slice(-150);
        return [
          [
            id,
            {
              fetchedAt: entry.updatedAt,
              page: {
                messages,
                nextCursor: null,
                previousCursor:
                  entry.snapshot.hasMoreOlder ||
                  entry.snapshot.messages.length > messages.length
                    ? (messages[0]?.id ?? null)
                    : null,
              },
            },
          ],
        ];
      })
    );
  }

  /**
   * The store is read on every render, so it must return a STABLE object while
   * nothing changed. Rebuilding the snapshot only on mutation is what keeps
   * `useSyncExternalStore` from looping.
   */
  getServerSnapshot = (conversationId: string): TranscriptSnapshot =>
    this.getSnapshot(conversationId);

  // ---- mutations -------------------------------------------------------------

  #patch(conversationId: string, patch: Partial<TranscriptSnapshot>): void {
    const entry = this.#entries.get(conversationId);
    const base = entry?.snapshot ?? EMPTY_SNAPSHOT;
    const next: TranscriptSnapshot = { ...base, ...patch };
    if (entry) {
      entry.snapshot = next;
      if (patch.messages) {
        entry.updatedAt = Date.now();
      }
      entry.version += 1;
    } else {
      this.#entries.set(conversationId, {
        pages: [],
        peerTypingTimer: null,
        snapshot: next,
        updatedAt: 0,
        version: 1,
      });
    }
    for (const listener of this.#listeners) {
      listener();
    }
  }

  #flatten(conversationId: string): MessageData[] {
    const pages = this.#entries.get(conversationId)?.pages ?? [];
    return orderedCopy(
      [
        ...new Map(
          pages
            .flatMap((page) => page.messages)
            .map((message) => [message.id, message])
        ).values(),
      ],
      (left, right) =>
        Date.parse(left.createdAt) - Date.parse(right.createdAt) ||
        left.id.localeCompare(right.id)
    );
  }

  /** Folds a freshly fetched page set in. Used for the first load and a refresh. */
  setPages(
    conversationId: string,
    page: MessagePage,
    fetchedAt = Date.now(),
    atRequest?: readonly MessageData[]
  ): void {
    const entry = this.#entries.get(conversationId);
    const previous = entry?.snapshot.initialLoaded
      ? entry.snapshot.messages
      : this.#flatten(conversationId);
    const byId = new Map(previous.map((message) => [message.id, message]));
    const issued =
      atRequest && atRequest !== previous
        ? new Map(atRequest.map((row) => [row.id, row]))
        : null;
    for (const message of page.messages) {
      const old = byId.get(message.id);
      // Keep hides and deletes that happened after the read started. A fresh
      // request can still undo a failed optimistic delete.
      if (!old && issued?.has(message.id)) {
        continue;
      }
      const original = issued?.get(message.id);
      const changedDuringRead = !atRequest || (issued && original !== old);
      // Reactions can change without incrementing the ciphertext revision.
      if (
        old &&
        ((changedDuringRead && old.deletedAt && !message.deletedAt) ||
          (old.revision !== message.revision &&
            !shouldReplaceMessageRevision(old, message)) ||
          JSON.stringify(old) === JSON.stringify(message))
      ) {
        continue;
      }
      const reactionsChanged =
        old && issued && old.reactions !== original?.reactions;
      byId.set(
        message.id,
        reactionsChanged ? { ...message, reactions: old.reactions } : message
      );
    }
    const messages = orderedCopy(
      [...byId.values()],
      (left, right) =>
        Date.parse(left.createdAt) - Date.parse(right.createdAt) ||
        left.id.localeCompare(right.id)
    );
    const merged = {
      ...page,
      messages,
      previousCursor: entry?.snapshot.initialLoaded
        ? (entry.pages.at(-1)?.previousCursor ?? null)
        : page.previousCursor,
    };
    if (entry) {
      entry.pages = [merged];
      entry.updatedAt = fetchedAt;
      if (
        entry.snapshot.initialLoaded &&
        !entry.snapshot.error &&
        !entry.snapshot.loading &&
        !entry.snapshot.loadingOlder &&
        entry.snapshot.hasMoreNewer === Boolean(page.nextCursor) &&
        messages.length === previous.length &&
        messages.every((message, index) => message === previous[index])
      ) {
        return;
      }
    } else {
      this.#entries.set(conversationId, {
        pages: [merged],
        peerTypingTimer: null,
        snapshot: EMPTY_SNAPSHOT,
        updatedAt: Date.now(),
        version: 0,
      });
    }
    this.#patch(conversationId, {
      error: null,
      hasMoreNewer: Boolean(page.nextCursor),
      hasMoreOlder: entry?.snapshot.initialLoaded
        ? entry.snapshot.hasMoreOlder
        : Boolean(page.previousCursor),
      initialLoaded: true,
      loading: false,
      loadingOlder: false,
      messages,
    });
    const updatedEntry = this.#entries.get(conversationId);
    if (updatedEntry) {
      updatedEntry.updatedAt = fetchedAt;
    }
  }

  // An anchor is a different contiguous window, not another page to merge across a gap.
  replaceWindow(conversationId: string, page: MessagePage): void {
    const entry = this.#entries.get(conversationId);
    if (entry) {
      this.#entries.set(conversationId, {
        ...entry,
        pages: [],
        snapshot: { ...entry.snapshot, initialLoaded: false, messages: [] },
      });
    }
    this.setPages(conversationId, page);
  }

  // The loaded pages for an anchored-write reconcile. Read-only: the caller
  // reconciles the fetched window against these and installs the result.
  getPages(conversationId: string): readonly MessagePage[] {
    return this.#entries.get(conversationId)?.pages ?? [];
  }

  /** Prepends an older page, keeping the transcript oldest-first. */
  prependOlder(conversationId: string, page: MessagePage): void {
    const entry = this.#entries.get(conversationId);
    if (!entry) {
      this.setPages(conversationId, page);
      return;
    }
    entry.pages = [...entry.pages, page];
    this.#patch(conversationId, {
      error: null,
      hasMoreOlder: Boolean(page.previousCursor),
      loadingOlder: false,
      messages: this.#flatten(conversationId),
    });
  }

  /** Appends a newer page (only reachable after an anchored jump). */
  appendNewer(conversationId: string, page: MessagePage): void {
    const entry = this.#entries.get(conversationId);
    if (!entry) {
      this.setPages(conversationId, page);
      return;
    }
    entry.pages = [...entry.pages, page];
    this.#patch(conversationId, {
      error: null,
      hasMoreNewer: Boolean(page.nextCursor),
      loadingOlder: false,
      messages: this.#flatten(conversationId),
    });
  }

  loadingOlder(conversationId: string): void {
    this.#patch(conversationId, { loadingOlder: true });
  }

  /** Marks a refresh in flight without discarding what is already readable. */
  setSnapshotLoading(conversationId: string, loading: boolean): void {
    const entry = this.#entries.get(conversationId);
    // Never flash the skeleton over a transcript that already has rows: the
    // reconcile poll fires while the user is reading.
    if (loading && entry?.snapshot.initialLoaded) {
      return;
    }
    this.#patch(conversationId, { loading });
  }

  /** A failed page load must not wipe a transcript that is already readable. */
  setError(conversationId: string, error: string): void {
    this.#patch(conversationId, {
      error,
      loading: false,
      loadingOlder: false,
    });
  }

  #publishRows(conversationId: string, entry: TranscriptEntry) {
    if (entry.snapshot.initialLoaded) {
      this.#patch(conversationId, { messages: this.#flatten(conversationId) });
    }
  }

  // ---- realtime folding ------------------------------------------------------

  // A forward may not know its destination until the server creates the chat.
  // Capture before the first await and check the actual destination on return.
  captureDelivery() {
    const started = this.#clearRevision;
    return (conversationId: string, message: MessageData) => {
      if (
        started >=
        (this.#clearedAt.get(conversationId) ?? this.#sessionRevision)
      ) {
        this.appendMessage(conversationId, message);
      }
    };
  }

  // Deduplicate stream events and POST acknowledgements by message ID.
  appendMessage(conversationId: string, message: MessageData): void {
    if (!this.#entries.has(conversationId)) {
      this.setSnapshotLoading(conversationId, true);
    }
    const entry = this.#entries.get(conversationId);
    if (!entry) {
      return;
    }
    // The stream may win the race with page one. Stage its rows in memory
    // so edits and deletes apply, but don't publish or persist a partial page.
    if (!entry.pages.length) {
      entry.pages = [{ messages: [], previousCursor: null }];
    }
    const pages = appendMessageToLastPage(entry.pages, message);
    if (!pages) {
      return;
    }
    this.getEntrances(conversationId).register(message.id);
    entry.pages = pages;
    this.#publishRows(conversationId, entry);
  }

  applyMessageEdit(conversationId: string, message: MessageData): void {
    const entry = this.#entries.get(conversationId);
    if (!entry) {
      return;
    }
    const previous = (
      entry.snapshot.initialLoaded
        ? entry.snapshot.messages
        : entry.pages[0]?.messages
    )?.find((row) => row.id === message.id);
    if (previous && !shouldReplaceMessageRevision(previous, message)) {
      return;
    }
    const pages = updateMessageInPages(entry.pages, message);
    if (!pages) {
      return;
    }
    entry.pages = pages;
    this.#publishRows(conversationId, entry);
  }

  applyMessageReactions(
    conversationId: string,
    messageId: string,
    reactions: MessageReactionSummary[]
  ): void {
    const entry = this.#entries.get(conversationId);
    if (!entry) {
      return;
    }
    let changed = false;
    entry.pages = entry.pages.map((page) => {
      let pageChanged = false;
      const messages = page.messages.map((message) => {
        if (message.id !== messageId) {
          return message;
        }
        changed = true;
        pageChanged = true;
        return { ...message, reactions };
      });
      return pageChanged ? { ...page, messages } : page;
    });
    if (changed) {
      this.#publishRows(conversationId, entry);
    }
  }

  applyMessageDeleted(
    conversationId: string,
    messageId: string,
    deletedAt: Date
  ): void {
    const entry = this.#entries.get(conversationId);
    if (!entry) {
      return;
    }
    const pages = markMessagesDeletedInPages(
      entry.pages,
      new Set([messageId]),
      deletedAt
    );
    if (!pages) {
      return;
    }
    entry.pages = pages;
    this.#publishRows(conversationId, entry);
  }

  /** "Delete for me": the rows leave the transcript entirely. */
  removeMessages(conversationId: string, ids: ReadonlySet<string>): void {
    const entry = this.#entries.get(conversationId);
    if (!entry) {
      return;
    }
    const pages = removeMessagesFromPages(entry.pages, ids);
    if (!pages) {
      return;
    }
    entry.pages = pages;
    this.#publishRows(conversationId, entry);
  }

  setPeerTyping(conversationId: string, typing: boolean): void {
    const entry = this.#entries.get(conversationId);
    if (entry?.peerTypingTimer) {
      clearTimeout(entry.peerTypingTimer);
      entry.peerTypingTimer = null;
    }
    this.#patch(conversationId, { peerTyping: typing });
    if (!typing) {
      return;
    }
    // The server never expires a typing indicator, so the client has to. Cleared
    // early if the peer sends a message (appendMessage is not the hook for that,
    // so the thread calls setPeerTyping(false) on receipt) and by this timer.
    const timer = setTimeout(() => {
      this.setPeerTyping(conversationId, false);
    }, 6000);
    if (typeof timer === "object" && timer !== null && "unref" in timer) {
      (timer as { unref: () => void }).unref();
    }
    const current = this.#entries.get(conversationId);
    if (current) {
      current.peerTypingTimer = timer;
    }
  }

  reconcileReceipts(
    conversation: Pick<
      MessageConversationData,
      "id" | "members" | "membershipSeq"
    >,
    owner: string
  ): void {
    const ledger =
      this.#receipts.get(conversation.id) ?? new ConversationReceipts();
    ledger.reconcile(owner, conversation.members, conversation.membershipSeq);
    this.#receipts.set(conversation.id, ledger);
    this.setPeerWatermarks(conversation.id, ledger.snapshot());
    const readAt = conversation.members.find(
      (member) => member.userId === owner
    )?.lastReadAt;
    const current = this.getSnapshot(conversation.id).myLastReadAt;
    if (readAt && (!current || Date.parse(readAt) > Date.parse(current))) {
      this.setMyLastReadAt(conversation.id, readAt);
    }
  }

  invalidateReceipts(conversationId: string): void {
    this.#receipts.delete(conversationId);
    this.setPeerWatermarks(conversationId, EMPTY_SNAPSHOT.peerWatermarks);
  }

  advanceReceipt(
    conversationId: string,
    owner: string,
    userId: string,
    update: { deliveredAt?: string; readAt?: string }
  ): boolean {
    const ledger = this.#receipts.get(conversationId);
    if (!ledger?.advance(owner, userId, update)) {
      return false;
    }
    this.setPeerWatermarks(conversationId, ledger.snapshot());
    return true;
  }

  setPeerWatermarks(conversationId: string, watermarks: PeerWatermarks): void {
    const current = this.getSnapshot(conversationId).peerWatermarks;
    if (
      current.readAt !== watermarks.readAt ||
      current.deliveredAt !== watermarks.deliveredAt
    ) {
      this.#patch(conversationId, { peerWatermarks: watermarks });
    }
  }

  // A live arrival landed past the end of the window on screen (an anchored
  // history window after a search jump). The window cannot take it without a
  // gap, so it is flagged as newer content instead: the "latest messages"
  // control appears and loadNewest fetches it.
  markNewerAvailable(conversationId: string): void {
    const entry = this.#entries.get(conversationId);
    if (!entry || entry.snapshot.hasMoreNewer) {
      return;
    }
    this.#patch(conversationId, { hasMoreNewer: true });
  }

  setMyLastReadAt(conversationId: string, value: string | null): void {
    this.#patch(conversationId, { myLastReadAt: value });
  }

  clear(conversationId: string): void {
    this.#clearRevision += 1;
    this.#clearedAt.set(conversationId, this.#clearRevision);
    const entry = this.#entries.get(conversationId);
    if (entry?.peerTypingTimer) {
      clearTimeout(entry.peerTypingTimer);
    }
    this.#entries.delete(conversationId);
    this.#receipts.delete(conversationId);
    this.#entrances.delete(conversationId);
    for (const listener of this.#listeners) {
      listener();
    }
  }

  clearAll(): void {
    this.#clearRevision += 1;
    this.#sessionRevision = this.#clearRevision;
    this.#clearedAt.clear();
    for (const entry of this.#entries.values()) {
      if (entry.peerTypingTimer) {
        clearTimeout(entry.peerTypingTimer);
      }
    }
    this.#entries.clear();
    this.#receipts.clear();
    this.#entrances.clear();
    for (const listener of this.#listeners) {
      listener();
    }
  }
}

// The id of the first unread row in the loaded window, or null. The thread renders
// the divider above it.
export function unreadBoundaryId(
  snapshot: TranscriptSnapshot,
  myUserId: string
): string | null {
  return firstUnreadMessageId({
    lastReadAt: snapshot.myLastReadAt,
    messages: snapshot.messages,
    myUserId,
  });
}

// Whether a history read is worth retrying rather than surfacing. A throttled read,
// a 401 from a flapping session, a 5xx blip and a dropped fetch all heal on their
// own; a 404 does not.
export function shouldRetryHistory(error: unknown): boolean {
  return (
    isHistoryThrottled(error) ||
    isHistoryUnauthorized(error) ||
    isHistoryServerError(error) ||
    isHistoryNetworkError(error)
  );
}

export function isThrottled(error: unknown): boolean {
  return error instanceof HistoryThrottledError;
}

export const transcriptStore = new TranscriptStore();
