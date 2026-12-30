import { describe, expect, test } from "bun:test";

import {
  ERROR_FILL,
  GOOEY_FILL,
  toastFeedback,
} from "@asm/ui/lib/toast-feedback";
import { toastGlyph } from "@asm/ui/lib/toast-symbols";

describe("shared web and native toast feedback", () => {
  test("Amplify and Mute use voting arrows, including when undone", () => {
    for (const [title, symbol] of [
      ["+1 Aura", "Upvote"],
      ["Amplify", "Upvote"],
      ["Amplified", "Upvote"],
      ["Amplification Removed", "UpvoteRemoved"],
      ["Mute", "Downvote"],
      ["Muted", "Downvote"],
      ["Mute Removed", "DownvoteRemoved"],
    ] as const) {
      expect(toastFeedback({ title }).symbol).toBe(symbol);
    }
    const up = toastGlyph("Upvote", false);
    const down = toastGlyph("Downvote", false);
    expect(up.color).not.toBe(down.color);
    expect(up.path).not.toBe(down.path);
    expect(toastGlyph("UpvoteRemoved", false).path).not.toBe(up.path);
    expect(toastGlyph("DownvoteRemoved", false).path).not.toBe(down.path);
  });

  test("opposite actions have distinct symbols", () => {
    for (const [on, off] of [
      ["Muted", "Mute Removed"],
      ["Bookmarked", "Bookmark Removed"],
      ["Followed", "Unfollowed"],
      ["Notifications on", "Notifications off"],
      ["+1 Aura", "Amplification Removed"],
      ["Eddie Created", "Eddie Deleted"],
      ["Account Connected", "Account Unlinked"],
    ]) {
      expect(toastFeedback({ title: on }).symbol).not.toBe(
        toastFeedback({ title: off }).symbol
      );
    }
  });

  test("a copy, a deletion, a hidden post and a sent message each have their own icon", () => {
    expect(toastFeedback({ title: "Link Copied" }).symbol).toBe("Copy");
    expect(toastFeedback({ title: "Link copied" }).symbol).toBe("Copy");
    expect(toastFeedback({ title: "Not interested" }).symbol).toBe("EyeOff");
    expect(toastFeedback({ title: "Message Sent!" }).symbol).toBe("Send");
    expect(toastFeedback({ description: "Post deleted" })).toMatchObject({
      symbol: "Trash2",
      title: "Deleted",
    });
    expect(toastFeedback({ description: "Post updated" })).toMatchObject({
      symbol: "Pencil",
      title: "Updated",
    });
  });
  test("explicit symbols work for dynamic titles", () => {
    expect(
      toastFeedback({ title: "Shared to 6 chats", symbol: "Share2" }).symbol
    ).toBe("Share2");
    expect(toastFeedback({ title: "Posted" })).toMatchObject({
      symbol: "Check",
      fill: GOOEY_FILL,
      error: false,
    });
  });
  test("failures use a warning and a different surface even when the failed action was a save", () => {
    for (const message of [
      { title: "Couldn't share" },
      { title: "Delete failed" },
      { title: "Media unavailable" },
      { title: "Saved in asocialmedia; Bluesky sync failed" },
      { title: "Saved", variant: "destructive" as const },
    ]) {
      expect(toastFeedback(message)).toMatchObject({
        error: true,
        fill: ERROR_FILL,
        symbol: "TriangleAlert",
      });
    }
    expect(ERROR_FILL).not.toBe(GOOEY_FILL);
    expect(toastFeedback({ variant: "destructive" }).title).toBe("Error");
  });
});
