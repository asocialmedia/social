import type { DecryptEntry } from "./decryptor";
import type { MessageData } from "./types";

// Delivery/read receipts for a message's options sheet.
//
// Receipts are watermark-based: the server stores one `lastDeliveredAt` and one
// `lastReadAt` per conversation member (the newest message that member has acked /
// read) instead of a row per message. A message's receipt is therefore a pure
// comparison against the peer's watermarks -- no extra query, no per-message
// storage. History that predates the feature has null watermarks and reports only
// "sent", never a fabricated delivery.
//
// Kept pure so the boundary math is unit-tested apart from rendering and the
// realtime stream.

export type MessageReceipt = "sent" | "delivered" | "read";

export interface MessageReceiptInfo {
  // The qualifying watermark's epoch millis (read wins over delivered), or null
  // for "sent" and for unparseable timestamps.
  at: number | null;
  status: MessageReceipt;
}

export interface PeerWatermarks {
  // Epoch millis of the peer's delivery watermark, or null when never acked.
  deliveredAt: number | null;
  // Epoch millis of the peer's read watermark, or null when never read.
  readAt: number | null;
}

export const EMPTY_WATERMARKS: PeerWatermarks = {
  deliveredAt: null,
  readAt: null,
};

function toTime(value: Date | string | null | undefined): number | null {
  if (typeof value !== "string" && !(value instanceof Date)) {
    return null;
  }
  const date = typeof value === "string" ? new Date(value) : value;
  const time = date.getTime();
  return Number.isNaN(time) ? null : time;
}

// The receipt of one message. Only own messages carry a receipt; a received
// message returns null (the recipient has nothing to confirm to itself). A message
// with an unparseable timestamp degrades to "sent" with no time rather than
// claiming a delivery it cannot verify.
export function getMessageReceipt(params: {
  createdAt: Date | string;
  mine: boolean;
  watermarks: PeerWatermarks;
}): MessageReceiptInfo | null {
  if (!params.mine) {
    return null;
  }
  const created = toTime(params.createdAt);
  if (created === null) {
    return { at: null, status: "sent" };
  }
  if (
    params.watermarks.readAt !== null &&
    params.watermarks.readAt >= created
  ) {
    return { at: params.watermarks.readAt, status: "read" };
  }
  if (
    params.watermarks.deliveredAt !== null &&
    params.watermarks.deliveredAt >= created
  ) {
    return { at: params.watermarks.deliveredAt, status: "delivered" };
  }
  return { at: null, status: "sent" };
}

// A short, human label for the receipt row in the options sheet.
export function receiptLabel(receipt: MessageReceipt): string {
  if (receipt === "read") {
    return "Read";
  }
  if (receipt === "delivered") {
    return "Delivered";
  }
  return "Sent";
}

// Merges a watermark update without ever moving backwards. The realtime stream
// and the initial conversation detail can arrive in either order, and a stale
// event must not retract a receipt.
export function advanceWatermark(
  current: number | null,
  next: number | null
): number | null {
  if (next === null) {
    return current;
  }
  if (current === null) {
    return next;
  }
  return Math.max(current, next);
}

const oldestWatermark = (values: (number | null)[]) =>
  values.some((value) => value === null)
    ? null
    : Math.min(...values.filter((value): value is number => value !== null));

interface ReceiptMember {
  lastDeliveredAt?: Date | string | null;
  lastReadAt?: Date | string | null;
  leftAt?: string | null;
  userId: string;
}

function combine(peers: PeerWatermarks[]): PeerWatermarks {
  if (!peers.length) {
    return EMPTY_WATERMARKS;
  }
  return {
    deliveredAt: oldestWatermark(peers.map((peer) => peer.deliveredAt)),
    readAt: oldestWatermark(peers.map((peer) => peer.readAt)),
  };
}

// Keep only peer IDs and their individual acknowledgements in memory. A
// group receipt advances when its slowest active member catches up. A
// membership change can lower that minimum, unlike a stale detail response.
export class ConversationReceipts {
  readonly #peers = new Map<string, PeerWatermarks>();
  #owner = "";
  #sequence = 0;

  reconcile(owner: string, members: ReceiptMember[], sequence = 0) {
    if (owner === this.#owner && sequence < this.#sequence) {
      return;
    }
    if (owner !== this.#owner || sequence !== this.#sequence) {
      this.#peers.clear();
    }
    this.#owner = owner;
    this.#sequence = sequence;
    const active = new Set<string>();
    for (const member of members) {
      if (member.userId === owner || member.leftAt) {
        continue;
      }
      active.add(member.userId);
      const current = this.#peers.get(member.userId);
      this.#peers.set(member.userId, {
        deliveredAt: advanceWatermark(
          current?.deliveredAt ?? null,
          toTime(member.lastDeliveredAt)
        ),
        readAt: advanceWatermark(
          current?.readAt ?? null,
          toTime(member.lastReadAt)
        ),
      });
    }
    for (const id of this.#peers.keys()) {
      if (!active.has(id)) {
        this.#peers.delete(id);
      }
    }
  }

  advance(
    owner: string,
    userId: string,
    event: { readAt?: string; deliveredAt?: string }
  ) {
    const current = this.#peers.get(userId);
    if (owner !== this.#owner || !current) {
      return false;
    }
    const readAt = toTime(event.readAt);
    current.readAt = advanceWatermark(current.readAt, readAt);
    // A live read acknowledges delivery even when its delivery event was lost.
    current.deliveredAt = advanceWatermark(
      current.deliveredAt,
      readAt ?? toTime(event.deliveredAt)
    );
    return true;
  }

  snapshot() {
    return combine([...this.#peers.values()]);
  }
}

// Both the ordinary transcript and the options sheet must wait for a confirmed,
// decrypted row. A protected attachment has its own independent seen receipt.
export function visibleMessageReceipt(
  message: Pick<MessageData, "createdAt" | "senderId" | "deletedAt">,
  entry: DecryptEntry | undefined,
  owner: string | null,
  watermarks: PeerWatermarks
) {
  if (
    !owner ||
    message.senderId !== owner ||
    message.deletedAt ||
    !entry ||
    typeof entry !== "object" ||
    (entry.type === "media" &&
      "attachments" in entry &&
      entry.attachments.some((attachment) => attachment.kind === "view-once"))
  ) {
    return null;
  }
  return getMessageReceipt({
    createdAt: message.createdAt,
    mine: true,
    watermarks,
  });
}

export function peerWatermarks(
  members: ReceiptMember[] | undefined,
  myUserId: string | undefined
): PeerWatermarks {
  if (!members || !myUserId) {
    return EMPTY_WATERMARKS;
  }
  const receipts = new ConversationReceipts();
  receipts.reconcile(myUserId, members);
  return receipts.snapshot();
}
