// Delivery/read receipts for the message options pane.
//
// Receipts are watermark-based: the server stores one `lastDeliveredAt` and one
// `lastReadAt` per conversation member (the newest message that member has
// acked / read) instead of a row per message. A message's receipt is therefore a
// pure comparison against the peer's watermarks — no extra query, no per-message
// storage. History that predates the feature has null watermarks and reports
// only "sent", never a fabricated delivery.
//
// Kept pure so the boundary math is unit-tested apart from rendering and the
// realtime stream.

export type MessageReceipt = "sent" | "delivered" | "read";

export interface MessageReceiptInfo {
  // The qualifying watermark's epoch millis (read wins over delivered), or null
  // for "sent" and for unparseable timestamps. The pane renders it as the
  // received time; "Sent" already shows the message's own createdAt.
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
  if (value === null || value === undefined) {
    return null;
  }
  const date = typeof value === "string" ? new Date(value) : value;
  const time = date.getTime();
  return Number.isNaN(time) ? null : time;
}

// The receipt of one message. Only own messages carry a receipt; a received
// message returns null (the recipient has nothing to confirm to itself). A
// message with an unparseable timestamp degrades to "sent" with no time rather
// than claiming a delivery it cannot verify.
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

// A short, human label for the receipt row in the options pane.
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

interface Member {
  lastDeliveredAt?: Date | string | null;
  lastReadAt?: Date | string | null;
  leftAt?: Date | string | null;
  userId: string;
}

export type ReceiptRoster = ReadonlyMap<string, PeerWatermarks>;

// Keep independent high water marks. A stale detail must not retract a live
// receipt and a newly joined member must not inherit another member's read.
export function mergeReceiptRoster(
  members: readonly Member[] | undefined,
  myUserId: string | undefined,
  previous: ReceiptRoster = new Map()
): ReceiptRoster {
  const next = new Map<string, PeerWatermarks>();
  if (!myUserId) {
    return next;
  }
  for (const member of members ?? []) {
    if (member.leftAt || member.userId === myUserId) {
      continue;
    }
    const prior = previous.get(member.userId) ?? EMPTY_WATERMARKS;
    next.set(member.userId, {
      deliveredAt: advanceWatermark(
        prior.deliveredAt,
        toTime(member.lastDeliveredAt)
      ),
      readAt: advanceWatermark(prior.readAt, toTime(member.lastReadAt)),
    });
  }
  return next;
}

export function applyReceipt(
  roster: ReceiptRoster,
  userId: string,
  timestamp: string,
  read: boolean
): ReceiptRoster {
  const current = roster.get(userId);
  const at = toTime(timestamp);
  if (!current || at === null) {
    return roster;
  }
  const deliveredAt = advanceWatermark(current.deliveredAt, at);
  const readAt = read ? advanceWatermark(current.readAt, at) : current.readAt;
  if (deliveredAt === current.deliveredAt && readAt === current.readAt) {
    return roster;
  }
  return new Map(roster).set(userId, { deliveredAt, readAt });
}

export function receiptFloor(roster: ReceiptRoster): PeerWatermarks {
  if (!roster.size) {
    return EMPTY_WATERMARKS;
  }
  const floor = (field: keyof PeerWatermarks) => {
    let earliest = Infinity;
    for (const peer of roster.values()) {
      const mark = peer[field];
      if (mark === null) {
        return null;
      }
      earliest = Math.min(earliest, mark);
    }
    return earliest;
  };
  return { deliveredAt: floor("deliveredAt"), readAt: floor("readAt") };
}

export function peerWatermarks(
  members: readonly Member[] | undefined,
  myUserId?: string
): PeerWatermarks {
  return receiptFloor(mergeReceiptRoster(members, myUserId));
}
