import { expect, mock, test } from "bun:test";

import type { CommunityChatMessage } from "@asm/messages";

import { createCommunityChatSender } from "./chat-submission";
import type { CommunitySubmission } from "./chat-submission";

const id = "client-generated";
const content = "First draft";
const message: CommunityChatMessage = {
  changeSequence: "1",
  clientId: id,
  createdAt: "2026-01-01T00:00:00Z",
  deletedAt: null,
  editedAt: null,
  id: "server-message",
  payload: { content, type: "text" },
  replyToId: null,
  revision: 0,
  roomId: "room",
  sender: { avatarUrl: null, displayName: "Test", id: "me", username: "test" },
  senderId: "me",
  sequence: "1",
};

test("the input clears immediately and a live receipt wins over a lost response", async () => {
  const first = Promise.withResolvers<CommunityChatMessage>();
  const publish = mock((_next: CommunitySubmission | null) => {});
  const sender = createCommunityChatSender(() => first.promise, publish);
  let input = content;
  const sending = sender.send({ clientId: id, content }, () => {
    input = "";
  });
  expect(input).toBe("");
  expect(publish).toHaveBeenLastCalledWith({
    status: "sending",
    outgoing: { clientId: id, content },
  });
  input = "Next draft";
  sender.observe([{ ...message, senderId: "someone else" }], "me");
  expect(publish).toHaveBeenCalledTimes(1);
  sender.observe([message], "me");
  expect(publish).toHaveBeenLastCalledWith(null);
  first.reject(new Error("Connection timed out"));
  expect(await sending).toEqual(message);
  expect(input).toBe("Next draft");
});

test("a failed sticker can retry with the original id and reply target", async () => {
  let attempts = 0;
  const outgoing = { clientId: id, replyToId: "reply", stickerId: "sticker" };
  const post = mock(
    (
      _outgoing: Parameters<Parameters<typeof createCommunityChatSender>[0]>[0]
    ) => {
      attempts += 1;
      return attempts === 1
        ? Promise.reject(new Error("Unavailable"))
        : Promise.resolve(message);
    }
  );
  const publish = mock((_next: CommunitySubmission | null) => {});
  const sender = createCommunityChatSender(post, publish);
  expect(await sender.send(outgoing)).toBeNull();
  expect(publish).toHaveBeenLastCalledWith({
    status: "failed",
    error: "Unavailable",
    outgoing,
  });
  expect(await sender.retry()).toEqual(message);
  expect(post.mock.calls.map((call) => call[0])).toEqual([outgoing, outgoing]);
});

test("a late response cannot revive a submission after leaving the room", async () => {
  const first = Promise.withResolvers<CommunityChatMessage>();
  const publish = mock((_next: CommunitySubmission | null) => {});
  const sender = createCommunityChatSender(() => first.promise, publish);
  const pending = sender.send({ clientId: id, content });
  sender.reset();
  first.resolve(message);
  expect(await pending).toBeNull();
  expect(publish).toHaveBeenLastCalledWith(null);
});

test("a signed-in sender's later receipt clears the retry and permits another send", async () => {
  const post = mock(() => Promise.reject(new Error("Timed out")));
  const publish = mock((_next: CommunitySubmission | null) => {});
  const sender = createCommunityChatSender(post, publish);
  expect(await sender.send({ clientId: id, content })).toBeNull();
  expect(publish.mock.calls.at(-1)?.[0]?.status).toBe("failed");
  sender.observe([message], "me");
  expect(publish).toHaveBeenLastCalledWith(null);
  expect(await sender.send({ clientId: "next", content: "Next" })).toBeNull();
  expect(post).toHaveBeenCalledTimes(2);
});
