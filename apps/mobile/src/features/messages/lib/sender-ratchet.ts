// The next ratchet index this device should send at, per conversation, kept
// outside the transcript window. Web keeps the same counter in its outbox
// (lib/messages/outbox.ts nextRatchetIndex).
//
// Deriving the index from the rows on screen undercounted whenever the window
// was anchored in history after a search jump, and two sends started together
// (the composer and the share picker) read the same window and picked the same
// index. Each send now reserves an index here, so concurrent sends get distinct
// ones, and every own message that is seen (sent, echoed or loaded) raises the
// floor. The server still answers a stale index with 409 and the expected one,
// which covers other devices on the same account.

export interface SenderRatchet {
  send: <T extends { ratchetIndex: number }>(
    conversationId: string,
    floor: number,
    deliver: (index: number) => Promise<T>
  ) => Promise<T>;
  forget: () => void;
  observe: (conversationId: string, ratchetIndex: number) => void;
  reserve: (conversationId: string, windowFloor: number) => number;
}

export function createSenderRatchet(): SenderRatchet {
  const confirmed = new Map<string, number>();
  const pending = new Map<string, Set<number>>();
  const observe = (conversationId: string, ratchetIndex: number) => {
    if (Number.isSafeInteger(ratchetIndex) && ratchetIndex >= 0) {
      confirmed.set(
        conversationId,
        Math.max(confirmed.get(conversationId) ?? 0, ratchetIndex + 1)
      );
    }
  };
  const reserve = (conversationId: string, floor: number) => {
    const indexes = pending.get(conversationId) ?? new Set<number>();
    let index = Math.max(confirmed.get(conversationId) ?? 0, floor);
    while (indexes.has(index)) {
      index += 1;
    }
    indexes.add(index);
    pending.set(conversationId, indexes);
    return index;
  };
  return {
    forget: () => {
      pending.clear();
      confirmed.clear();
    },
    observe,
    reserve,
    send: async (conversationId, floor, deliver) => {
      const index = reserve(conversationId, floor);
      const reservations = pending.get(conversationId);
      try {
        const sent = await deliver(index);
        if (reservations === pending.get(conversationId)) {
          observe(conversationId, sent.ratchetIndex);
        }
        return sent;
      } finally {
        reservations?.delete(index);
        if (
          reservations?.size === 0 &&
          pending.get(conversationId) === reservations
        ) {
          pending.delete(conversationId);
        }
      }
    },
  };
}

export const senderRatchet = createSenderRatchet();
