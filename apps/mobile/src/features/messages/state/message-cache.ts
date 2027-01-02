import type { ConversationListResponse } from "../lib/client";
import { boundedChatRead } from "../lib/lifecycle-recovery";
import type { MessagePage } from "../lib/types";
import { conversationListStore } from "./conversation-list-store";
import { transcriptStore } from "./transcript-store";

interface CiphertextCache {
  list: ConversationListResponse;
  scope: string;
  listFetchedAt: number;
  transcripts: Record<string, { fetchedAt: number; page: MessagePage }>;
}

export function messageCacheScope(
  apiBase: string,
  userId: string,
  identityPublicKey: string
): string {
  return JSON.stringify([apiBase, userId, identityPublicKey]);
}

let scope: string | null = null;
let generation = 0;
let hydration: Promise<void> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let subscriptions: (() => void)[] = [];

function cacheName(value: string): string {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 33 + (value.codePointAt(index) ?? 0)) % 4_294_967_296;
  }
  return `messages-ciphertext-v1-${hash.toString(16)}`;
}

// Persist encrypted rows only; decrypted previews, payloads and key material stay in memory.
function schedulePersist(): void {
  if (timer) {
    clearTimeout(timer);
  }
  const owner = scope;
  const revision = generation;
  timer = setTimeout(() => {
    timer = null;
    if (!owner || revision !== generation) {
      return;
    }
    const data: CiphertextCache = {
      list: conversationListStore.exportCiphertextResponse(),
      listFetchedAt: conversationListStore.getUpdatedAt(),
      scope: owner,
      transcripts: transcriptStore.exportCiphertextPages(),
    };
    void (async () => {
      try {
        const { writeSnapshot } = await import("@/lib/cache/persistent-file");
        if (revision !== generation) {
          return;
        }
        await writeSnapshot(cacheName(owner), {
          entries: { messages: { data, fetchedAt: Date.now() } },
          version: 1,
        });
      } catch {
        // Reconcile safely on the next request; do not expose source errors.
        // Cache IO is best effort.
      }
    })();
  }, 500);
}

export function clearMessageCacheSession(): void {
  generation += 1;
  scope = null;
  hydration = null;
  if (timer) {
    clearTimeout(timer);
  }
  timer = null;
  for (const unsubscribe of subscriptions) {
    unsubscribe();
  }
  subscriptions = [];
}

export function hydrateMessageCache(
  apiBase: string,
  userId: string,
  identityPublicKey: string
): Promise<void> {
  const owner = messageCacheScope(apiBase, userId, identityPublicKey);
  if (scope === owner && hydration) {
    return hydration;
  }
  // The authenticated inbox can finish before the first key bootstrap.
  // A change of identity still invalidates every previous row.
  const preserveInbox =
    scope === null &&
    conversationListStore
      .getSnapshot()
      .rows.every((row) => row.mineUserId === userId);
  clearMessageCacheSession();
  if (!preserveInbox) {
    conversationListStore.reset();
  }
  transcriptStore.clearAll();
  scope = owner;
  const revision = generation;
  hydration = (async () => {
    try {
      // Race only the IO. A late snapshot must never re-enter the stores.
      const snapshot = await boundedChatRead(
        async () => {
          const { readSnapshot } = await import("@/lib/cache/persistent-file");
          return readSnapshot<CiphertextCache>(cacheName(owner));
        },
        undefined,
        1500
      );
      const entry = snapshot.entries.messages;
      const data = entry?.data;
      if (
        revision !== generation ||
        data?.scope !== owner ||
        !entry ||
        Date.now() - entry.fetchedAt > 7 * 24 * 60 * 60 * 1000
      ) {
        return;
      }
      if (
        conversationListStore.getUpdatedAt() === 0 &&
        conversationListStore.getSnapshot().rows.length === 0 &&
        Array.isArray(data.list?.items) &&
        data.list.items.every((item) =>
          Array.isArray(item.conversation?.members)
        )
      ) {
        conversationListStore.replaceAll(
          {
            ...data.list,
            items: data.list.items.map((item) => ({
              ...item,
              lastMessage: item.lastMessage?.expiresAt
                ? null
                : item.lastMessage,
            })),
          },
          userId,
          data.listFetchedAt
        );
      }
      for (const [id, saved] of Object.entries(data.transcripts ?? {})) {
        const { page } = saved;
        if (
          !transcriptStore.getSnapshot(id).initialLoaded &&
          Array.isArray(page.messages) &&
          page.messages.every(
            (message) =>
              typeof message.id === "string" &&
              typeof message.ciphertext === "string" &&
              typeof message.iv === "string"
          )
        ) {
          transcriptStore.setPages(
            id,
            {
              ...page,
              messages: page.messages.filter((message) => !message.expiresAt),
            },
            saved.fetchedAt
          );
        }
      }
    } catch {
      // Reconcile safely on the next request; do not expose source errors.
      // A corrupt cache is discarded while server history remains intact.
    }
  })();
  void (async () => {
    const pending = hydration;
    await pending;
    if (hydration !== pending) {
      return;
    }
    subscriptions = [
      conversationListStore.subscribe(schedulePersist),
      transcriptStore.subscribe(schedulePersist),
    ];
    if (conversationListStore.getUpdatedAt() > 0) {
      schedulePersist();
    }
  })();
  return hydration;
}

export async function purgeCachedConversation(
  conversationId: string
): Promise<void> {
  generation += 1;
  if (timer) {
    clearTimeout(timer);
  }
  timer = null;
  transcriptStore.clear(conversationId);
  conversationListStore.clearSearchCache();
  conversationListStore.clearPreview(conversationId);
  const owner = scope;
  if (!owner) {
    return;
  }
  const { File, Paths } = await import("expo-file-system");
  const { snapshotFileName } = await import("@/lib/cache/persistent-cache");
  const file = new File(Paths.cache, snapshotFileName(cacheName(owner)));
  if (file.exists) {
    file.delete();
  }
}
