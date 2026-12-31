import { expect, test } from "bun:test";

import type { CommunityChatChange } from "@asm/messages";

import { replayCommunityChatChanges } from "./community-chat-api";

test("recovers multiple pages of missed changes including older edits and deletes", async () => {
  const changes: CommunityChatChange[] = Array.from(
    { length: 127 },
    (_, index) => ({
      changeSequence: String(index + 1),
      kind:
        ["message.updated", "message.deleted"][index - 125] ??
        "message.created",
      messageId: index >= 125 ? "first-message" : `message-${index}`,
      roomId: "room",
    })
  );
  const read: string[] = [];
  const applied: CommunityChatChange[] = [];
  let cursor = "0";
  await replayCommunityChatChanges({
    cursor: () => cursor,
    isActive: () => true,
    fetchPage: (after) => {
      read.push(after);
      const start = Number(after);
      const page = changes.slice(start, start + 50);
      return Promise.resolve({
        changes: page,
        hasMore: start + page.length < changes.length,
        nextChangeSequence: page.at(-1)?.changeSequence ?? after,
      });
    },
    apply(page) {
      applied.push(...page.changes);
      cursor = page.nextChangeSequence;
    },
  });
  expect(read).toEqual(["0", "50", "100"]);
  expect(applied).toEqual(changes);
});

test("a replay response cannot refill history after access is revoked", async () => {
  let active = true;
  let applied = false;
  await replayCommunityChatChanges({
    cursor: () => "0",
    isActive: () => active,
    fetchPage: () => {
      active = false;
      return Promise.resolve({
        changes: [],
        hasMore: false,
        nextChangeSequence: "0",
      });
    },
    apply: () => {
      applied = true;
    },
  });
  expect(applied).toBe(false);
});
