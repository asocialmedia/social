import { describe, expect, test } from "bun:test";

import { ACCESS_ENDED_MESSAGE } from "./access-ended";
import { isHiddenByBlock } from "./blocks";
import { hasLeftConversation, leftConversationResponse } from "./server";

test("the block predicate is the one the list route shares", () => {
  // Exported so the conversation list filters with the same rule the detail
  // gate applies. If the two ever drift, a blocked pair gets a conversation
  // it cannot open, or a den disappears from the rail for the wrong reason.
  expect(isHiddenByBlock("DM", "b", true)).toBe(true);
  expect(isHiddenByBlock("DM", "b", false)).toBe(false);
  expect(isHiddenByBlock("DEN", "b", true)).toBe(false);
  // No peer resolved yet: nothing to be blocked from, so nothing is hidden.
  expect(isHiddenByBlock("DM", undefined, false)).toBe(false);
});

function leftMember(userId: string, leftAt: Date | null) {
  return { leftAt, userId };
}

describe("hasLeftConversation", () => {
  test("a current member has not left", () => {
    expect(
      hasLeftConversation({ members: [leftMember("u-1", null)] }, "u-1")
    ).toBe(false);
  });

  test("a stamped member has left", () => {
    expect(
      hasLeftConversation(
        { members: [leftMember("u-1", new Date("2026-01-01T00:00:00.000Z"))] },
        "u-1"
      )
    ).toBe(true);
  });

  test("an absent leftAt means not left, so a DM row is never read as departed", () => {
    // Every DM member row and every fixture built before the column existed
    // carries no `leftAt` at all. Reading that as "left" would turn every DM
    // write into a refusal, which is the failure mode this guards.
    expect(
      hasLeftConversation(
        { members: [{ leftAt: undefined, userId: "u-1" }] },
        "u-1"
      )
    ).toBe(false);
  });

  test("a missing roster, or a reader not on it, is not left", () => {
    // Both are shapes the predicate is handed besides a full row. Absent reads as
    // "still here", which can only ever offer the write, and the write's own row
    // check still refuses if the person really is out.
    expect(hasLeftConversation({}, "u-1")).toBe(false);
    expect(
      hasLeftConversation({ members: [leftMember("u-2", null)] }, "u-1")
    ).toBe(false);
  });
});

describe("leftConversationResponse", () => {
  test("is a 403 that names the state, not a 404 that hides the conversation", async () => {
    // A departed member can still read the whole conversation, so answering "not
    // found" would be a lie. The code is what the client branches on to put the
    // composer into its read-only state rather than showing a retryable error.
    const response = leftConversationResponse();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: "MEMBERSHIP_ENDED",
      error: ACCESS_ENDED_MESSAGE,
    });
  });
});
