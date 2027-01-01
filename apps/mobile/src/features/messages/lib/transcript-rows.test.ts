import { expect, test } from "bun:test";

import {
  settleOutgoingMessage,
  startOutgoingMessage,
  withPendingOutgoing,
} from "./transcript-rows";
import type { OutgoingMessage, TranscriptItem } from "./transcript-rows";
import type { MessageData } from "./types";

const outgoing: OutgoingMessage = {
  acknowledged: false,
  id: "local-id",
  payload: { type: "text", content: "On my way." },
  revision: 2,
  startedAt: 100,
};

const acknowledged: MessageData = {
  ciphertext: "fixture",
  conversationId: "dm",
  createdAt: "2026-12-31T12:00:00.000Z",
  deletedAt: null,
  editedAt: null,
  id: outgoing.id,
  iv: "fixture",
  ratchetIndex: 1,
  senderId: "viewer",
};

test("the local bubble uses the server row's key before either acknowledgement arrives", () => {
  const local = startOutgoingMessage([], outgoing);
  const pending = withPendingOutgoing([], local);
  expect(pending).toEqual([
    { key: outgoing.id, kind: "outgoing", outgoing, receipt: null },
  ]);
  const liveRows: TranscriptItem[] = [
    { key: acknowledged.id, kind: "message", message: acknowledged },
  ];
  expect(withPendingOutgoing(liveRows, local)).toEqual(liveRows);
  expect(
    withPendingOutgoing(liveRows, settleOutgoingMessage(local, outgoing, true))
  ).toEqual(liveRows);
});

test("a failure clears only its bubble and a retry retains the original delivery key", () => {
  const local = startOutgoingMessage([], outgoing);
  expect(
    withPendingOutgoing([], settleOutgoingMessage(local, outgoing, false))
  ).toEqual([]);
  const retry = { ...outgoing, startedAt: 200 };
  const next = startOutgoingMessage(local, retry);
  expect(
    withPendingOutgoing([], settleOutgoingMessage(next, outgoing, false))
  ).toEqual([
    { key: outgoing.id, kind: "outgoing", outgoing: retry, receipt: null },
  ]);
});

test("an acknowledged echo does not reappear when its server row is cleared", () => {
  const settled = settleOutgoingMessage(
    startOutgoingMessage([], outgoing),
    outgoing,
    true
  );
  expect(withPendingOutgoing([], settled)).toEqual([]);
  const fresh = { ...outgoing, id: "fresh", revision: 3 };
  expect(startOutgoingMessage(settled, fresh)).toEqual([fresh]);
});

test("the provisional bubble shows a sent receipt when acknowledgement beats the first history page", () => {
  const settled = settleOutgoingMessage(
    startOutgoingMessage([], outgoing),
    outgoing,
    true
  );
  expect(withPendingOutgoing([], settled, true)).toEqual([
    {
      key: outgoing.id,
      kind: "outgoing",
      outgoing: { ...outgoing, acknowledged: true },
      receipt: { at: null, status: "sent" },
    },
  ]);
});

test("the first history load retains every acknowledged echo until its server rows can replace it", () => {
  let current: OutgoingMessage[] = [];
  for (let index = 0; index < 18; index += 1) {
    const next = { ...outgoing, id: `send-${index}` };
    current = settleOutgoingMessage(
      startOutgoingMessage(current, next, true),
      next,
      true
    );
  }
  const awaitingHistory = withPendingOutgoing([], current, true);
  expect(awaitingHistory).toHaveLength(18);
  expect(awaitingHistory.at(-1)?.key).toBe("send-0");
  expect(startOutgoingMessage(current, outgoing)).toHaveLength(17);
});
