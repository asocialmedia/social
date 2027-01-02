import type { IncognitoSession } from "@asm/messages";

// Build forward chronology first, then invert the complete rows for FlatList.
// Dividers remain above the messages they label even after the list is inverted.
import { reversedCopy } from "@/lib/format/ordered-copy";

import type { MessagePayload } from "./crypto";
import type { DecryptEntry } from "./decryptor";
import { formatTimeDivider, getMessageGroupMeta } from "./message-grouping";
import type { MessageReceiptInfo } from "./message-receipts";
import type { MessageData } from "./types";

export interface OutgoingMessage {
  id: string;
  payload: MessagePayload;
  startedAt: number;
  revision: number;
  acknowledged: boolean;
}

export type TranscriptItem =
  | { key: string; kind: "incognito"; session: IncognitoSession }
  | { key: string; kind: "message"; message: MessageData }
  | {
      key: string;
      kind: "outgoing";
      outgoing: OutgoingMessage;
      receipt: MessageReceiptInfo | null;
    }
  | { key: string; kind: "divider"; label: string }
  | { key: string; kind: "unread" };

// Rows are newest first. Once the newest visible message is readable, older
// rows can finish in place without holding the composer behind the opening screen.
export function hasPendingOpeningRows(
  rows: readonly TranscriptItem[],
  decrypted: ReadonlyMap<string, DecryptEntry>,
  outgoing: ReadonlyMap<string, OutgoingMessage>,
  initialCount: number
): boolean {
  for (const row of rows.slice(0, initialCount)) {
    if (row.kind === "outgoing" || outgoing.has(row.key)) {
      return false;
    }
    if (row.kind !== "message") {
      continue;
    }
    const entry = decrypted.get(row.key);
    return (
      !row.message.deletedAt && (entry === undefined || entry === "pending")
    );
  }
  return false;
}

export function startOutgoingMessage(
  current: OutgoingMessage[],
  outgoing: OutgoingMessage,
  waitingForInitialHistory = false
): OutgoingMessage[] {
  const active = current.filter(
    (entry) => entry.id !== outgoing.id && entry.revision === outgoing.revision
  );
  const confirmed = active.filter((entry) => entry.acknowledged);
  return [
    outgoing,
    ...active.filter((entry) => !entry.acknowledged),
    ...(waitingForInitialHistory ? confirmed : confirmed.slice(0, 16)),
  ];
}

export function settleOutgoingMessage(
  current: OutgoingMessage[],
  outgoing: OutgoingMessage,
  acknowledged: boolean
): OutgoingMessage[] {
  if (!acknowledged) {
    return current.filter((entry) => entry !== outgoing);
  }
  return current.map((entry) =>
    entry === outgoing ? { ...entry, acknowledged } : entry
  );
}

export function withPendingOutgoing(
  rows: TranscriptItem[],
  outgoing: readonly OutgoingMessage[],
  waitingForInitialHistory = false
): TranscriptItem[] {
  // Before the first page, the store can stage an acknowledged row without publishing it.
  const pending = outgoing.filter(
    (entry) => !entry.acknowledged || waitingForInitialHistory
  );
  if (!pending.length) {
    return rows;
  }
  const keys = new Set(rows.map((row) => row.key));
  // Keep the client ID as the list key so the receipt survives the handoff to the transcript.
  return [
    ...pending
      .filter((entry) => !keys.has(entry.id))
      .map((entry) => ({
        key: entry.id,
        kind: "outgoing" as const,
        outgoing: entry,
        receipt: entry.acknowledged
          ? { at: null, status: "sent" as const }
          : null,
      })),
    ...rows,
  ];
}

export function buildTranscriptRows(
  messages: MessageData[],
  unreadId: string | null,
  notices: readonly IncognitoSession[] = []
): TranscriptItem[] {
  const rows: TranscriptItem[] = [];
  for (const [index, message] of messages.entries()) {
    if (getMessageGroupMeta(messages, index).showTimeDivider) {
      const label = formatTimeDivider(message.createdAt);
      if (label) {
        rows.push({ key: `divider-${message.id}`, kind: "divider", label });
      }
    }
    if (message.id === unreadId) {
      rows.push({ key: `unread-${message.id}`, kind: "unread" });
    }
    rows.push({ key: message.id, kind: "message", message });
  }
  if (notices.length) {
    for (const session of notices) {
      rows.push({ key: `incognito-${session.id}`, kind: "incognito", session });
    }
    const timestampByKey = new Map(
      messages.map((message) => [
        message.id,
        new Date(message.createdAt).getTime(),
      ])
    );
    const at = (row: TranscriptItem): number =>
      (() => {
        if (row.kind === "incognito") {
          return Date.parse(row.session.startedAt);
        }
        if (row.kind === "message") {
          return new Date(row.message.createdAt).getTime();
        }
        return (
          timestampByKey.get(row.key.replace(/^(?:divider-|unread-)/u, "")) ?? 0
        );
      })();
    rows.sort((a, b) => at(a) - at(b));
  }
  return reversedCopy(rows);
}
