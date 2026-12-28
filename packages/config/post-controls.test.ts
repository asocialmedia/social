import { expect, test } from "bun:test";

import { editUnavailable, replyRestriction } from "./post-controls";

test("post edits close exactly at 24 hours, at five revisions or on moderation", () => {
  const post = { createdAt: "2026-12-01T00:00:00.000Z", editCount: 4 };
  const deadline = Date.parse("2026-12-02T00:00:00Z");
  expect(editUnavailable(post, deadline - 1)).toBeNull();
  expect(editUnavailable(post, deadline)).toContain("24-hour");
  expect(editUnavailable({ ...post, editCount: 5 }, deadline - 1)).toContain(
    "five"
  );
  expect(editUnavailable({ ...post, moderated: true }, deadline - 1)).toContain(
    "Moderated"
  );
});

test("only the author and followers can respond to a followers-only post", () => {
  const post = {
    userId: "author",
    replyPolicy: "followers",
    user: { followers: [{ followerId: "reader" }] },
  };
  expect(replyRestriction(post, "author")).toBeNull();
  expect(replyRestriction(post, "reader")).toBeNull();
  expect(replyRestriction(post, "other")).toContain("followers");
  expect(
    replyRestriction({ ...post, replyPolicy: "closed" }, "author")
  ).toContain("off");
  expect(
    replyRestriction({ ...post, replyPolicy: "everyone" }, "other")
  ).toBeNull();
});
