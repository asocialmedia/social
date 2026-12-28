import { expect, test } from "bun:test";

import {
  ConversationReceipts,
  visibleMessageReceipt,
} from "./message-receipts";

const received = "2026-12-28T12:00:01Z";
const read = "2026-12-28T12:00:02Z";
const own = { userId: "me" };
const peer = { userId: "peer" };
const content = { type: "text", content: "Test" } as const;
const message = { createdAt: received, senderId: "me", deletedAt: null };

test("each outgoing bubble keeps its own status when another message follows", () => {
  const receipts = new ConversationReceipts();
  receipts.reconcile("me", [own, peer]);
  receipts.advance("me", "peer", { readAt: read });
  // A stale detail fetch, delivered event and malformed timestamp cannot retract the live ack.
  receipts.reconcile("me", [own, { ...peer, lastReadAt: received }]);
  receipts.advance("me", "peer", { deliveredAt: received });
  receipts.advance("me", "peer", { readAt: "invalid" });
  const watermarks = receipts.snapshot();
  expect(visibleMessageReceipt(message, content, "me", watermarks)).toEqual({
    at: Date.parse(read),
    status: "read",
  });
  expect(
    visibleMessageReceipt(
      { ...message, createdAt: "2026-12-28T12:00:03Z" },
      content,
      "me",
      watermarks
    )?.status
  ).toBe("sent");
});

test("a Den waits for all current peers and ignores stale rosters and unknown accounts", () => {
  const receipts = new ConversationReceipts();
  const members = [
    own,
    peer,
    { userId: "other" },
    { userId: "gone", leftAt: received },
  ];
  receipts.reconcile("me", members, 3);
  for (const userId of ["me", "gone", "unknown"]) {
    expect(receipts.advance("me", userId, { readAt: read })).toBe(false);
  }
  expect(receipts.advance("other", "peer", { readAt: read })).toBe(false);
  receipts.advance("me", "peer", { readAt: read });
  expect(receipts.snapshot()).toEqual({ deliveredAt: null, readAt: null });
  receipts.advance("me", "other", { deliveredAt: received });
  expect(
    visibleMessageReceipt(message, content, "me", receipts.snapshot())?.status
  ).toBe("delivered");
  receipts.advance("me", "other", { readAt: received });
  expect(receipts.snapshot().readAt).toBe(Date.parse(received));
  receipts.reconcile("me", [...members, { userId: "new" }], 4);
  receipts.reconcile("me", [{ ...peer, lastReadAt: read }], 3);
  expect(receipts.snapshot().readAt).toBeNull();
  expect(receipts.advance("me", "new", { readAt: read })).toBe(true);
});

test("the ordinary receipt is hidden for incoming, deleted, incognito, pending, failed and view-once rows", () => {
  const marks = { deliveredAt: Date.parse(read), readAt: Date.parse(read) };
  expect(visibleMessageReceipt(message, content, "other", marks)).toBeNull();
  expect(visibleMessageReceipt(message, content, null, marks)).toBeNull();
  expect(
    visibleMessageReceipt({ ...message, deletedAt: read }, content, "me", marks)
  ).toBeNull();
  for (const entry of ["pending", "error", undefined] as const) {
    expect(visibleMessageReceipt(message, entry, "me", marks)).toBeNull();
  }
  expect(
    visibleMessageReceipt(
      message,
      {
        type: "media",
        attachments: [{ kind: "view-once", ref: "private" }],
      },
      "me",
      marks
    )
  ).toBeNull();
});
