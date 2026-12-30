import { describe, expect, mock, test } from "bun:test";

import type { PushDelivery } from "@asm/notifications/server";

import { messageAlert, processMessagePush } from "./message-push";

const notification = messageAlert("bob", "message-1");
test("push payloads contain no participant or conversation identifiers", () => {
  expect(notification.payload).toEqual({
    body: "You have a new message",
    path: "/messages",
    tag: "messages",
    title: "Asocialmedia",
  });
});
const job = { messageId: "message-1", recipientId: "bob" };
const success = {
  device: { failed: 0, sent: 1, unregistered: [] },
  web: { expired: [], failed: 0, sent: 0 },
};

describe("DM push jobs", () => {
  test("dispatches an eligible message to its recipient", async () => {
    const dispatch = mock((_notification: PushDelivery) =>
      Promise.resolve(success)
    );
    await processMessagePush(job, undefined, {
      dispatch,
      load: () => Promise.resolve(notification),
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0]?.[0]).toEqual(notification);
  });

  test("skips messages no longer eligible for an alert", async () => {
    const dispatch = mock((_notification: PushDelivery) =>
      Promise.resolve(success)
    );
    await processMessagePush(job, undefined, {
      dispatch,
      load: () => Promise.resolve(null),
    });
    expect(dispatch).not.toHaveBeenCalled();
  });

  test("transient delivery failure retries through the queue", async () => {
    await expect(
      processMessagePush(job, undefined, {
        dispatch: () => Promise.resolve({ ...success, retryable: true }),
        load: () => Promise.resolve(notification),
      })
    ).rejects.toThrow("Message push infrastructure unavailable");
  });
});

test("DM focus challenges change on every delivery and never reveal the room", () => {
  const first = messageAlert("viewer", "first", "private-chat");
  const next = messageAlert("viewer", "second", "private-chat");
  expect(first.payload.focus).toMatch(/^[a-f0-9-]{36}\.[a-f0-9]{64}$/);
  expect(first.payload.focus).not.toEqual(next.payload.focus);
  expect(JSON.stringify(first.payload)).not.toContain("private-chat");
});
