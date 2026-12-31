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
  expect(pending).toEqual([{ key: outgoing.id, kind: "outgoing", outgoing }]);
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
  ).toEqual([{ key: outgoing.id, kind: "outgoing", outgoing: retry }]);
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

test("a send before the first history page keeps its bubble after acknowledgement", () => {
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
    },
  ]);
});
