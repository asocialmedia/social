import { expect, test } from "bun:test";

import { deletionOwner, reviewDeletion } from "./deletion-receipt";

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
