import { expect, test } from "bun:test";

import {
  deletionOwner,
  reviewDeletion,
  describeDeletion,
} from "./deletion-receipt";

test("only the current account and the accepted receipt authorize clearing local message keys", () => {
  const receipt = "8b".repeat(32);
  const data = { userId: "me", receipt };
  const review = reviewDeletion(data, "me");
  const accepted = { status: "accepted", receipt };
  expect(review).toEqual({ code: receipt, userId: "me" });
  expect(deletionOwner(review, accepted, "me")).toBe("me");
  expect(deletionOwner(review, accepted, "peer")).toBeNull();
  expect(deletionOwner(review, { status: "accepted" }, "me")).toBeNull();
  expect(deletionOwner(review, { status: "denied", receipt }, "me")).toBeNull();
  expect(
    deletionOwner(review, { ...accepted, receipt: "2a".repeat(32) }, "me")
  ).toBeNull();
  expect(reviewDeletion(data, "peer")).toBeNull();
  expect(reviewDeletion({ proof: "legacy" }, "me")).toBeNull();
  expect(reviewDeletion({ ...data, receipt: "bad" }, "me")).toBeNull();
  expect(deletionOwner(null, accepted, "me")).toBeNull();
});

test("only explicit completion confirms deletion, even after the deadline", () => {
  const data = { purgeAt: "2020-01-01T00:00:00Z", pending: true };
  expect(describeDeletion({ ...data, status: "scheduled" })).toContain(
    "Upload cleanup is in progress"
  );
  expect(describeDeletion({ ...data, status: "finalizing" })).toContain(
    "Final cleanup is pending"
  );
  expect(describeDeletion({ status: "completed" })).toContain(
    "Account deletion complete"
  );
  expect(describeDeletion({ status: "scheduled" })).toBeNull();
  expect(describeDeletion(null)).toBeNull();
});
