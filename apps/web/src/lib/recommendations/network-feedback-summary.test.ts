import { expect, test } from "bun:test";

import { SignJWT } from "jose";

import {
  networkFeedbackSummary,
  verificationFailure,
} from "./network-feedback-summary";
import { verifyNetworkObservation } from "./network-observation";

test("feedback verification reasons and terminal outcomes each reconcile to the batch size", () => {
  const summary = networkFeedbackSummary(
    [
      "unsupported",
      "shortDwell",
      "unverified",
      "stale",
      "external",
      "native",
      "native",
    ],
    [
      "ignored",
      "ignored",
      "ignored",
      "ignored",
      "accepted",
      "unchanged",
      "retry",
    ]
  );
  expect(summary).toEqual({
    unsupportedEvents: 1,
    shortDwells: 1,
    unverifiedEvents: 1,
    expiredEvents: 0,
    tooOldEvents: 0,
    audienceMismatches: 0,
    invalidEvents: 0,
    interruptedVerifications: 0,
    unknownVerificationErrors: 1,
    staleEvents: 1,
    verifiedExternal: 1,
    verifiedNative: 2,
    attempts: 7,
    accepted: 1,
    unchanged: 1,
    ignored: 4,
    retries: 1,
  });
});

test("an all-external batch has no denominator for native decision coverage", () => {
  expect(
    networkFeedbackSummary(["external", "external"], ["accepted", "ignored"])
  ).toMatchObject({
    attempts: 2,
    verifiedNative: 0,
    verifiedExternal: 2,
    unverifiedEvents: 0,
    ignored: 1,
  });
});

async function failedObservation(value: string) {
  try {
    await verifyNetworkObservation("viewer", value);
  } catch (error) {
    return verificationFailure(error);
  }
  throw new Error("Expected observation rejection");
}

test("verification failures split by the first failed check without retaining claims or exception details", async () => {
  const now = Math.floor(Date.now() / 1000);
  const key = new TextEncoder().encode(process.env.BETTER_AUTH_SECRET);
  const sign = (audience: string | null, issued: number, expires: number) => {
    const jwt = new SignJWT({ postId: "private-post" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("asm:network-observation")
      .setIssuedAt(issued)
      .setExpirationTime(expires);
    if (audience) {
      jwt.setAudience(audience);
    }
    return jwt.sign(key);
  };
  const expired = await sign("viewer", now - 1200, now - 1);
  const aged = await sign("viewer", now - 1200, now + 3600);
  const wrong = await sign("private-viewer", now, now + 3600);
  const missing = await sign(null, now, now + 3600);
  const invalidSchema = await sign("viewer", now, now + 3600);
  const badSignature = `${wrong.slice(0, wrong.lastIndexOf(".") + 1)}AAAA`;
  const checks = await Promise.all(
    [
      expired,
      aged,
      wrong,
      missing,
      invalidSchema,
      badSignature,
      "private-input",
    ].map(failedObservation)
  );
  expect(checks).toEqual([
    "expired",
    "tooOld",
    "wrongAudience",
    "invalid",
    "invalid",
    "invalid",
    "invalid",
  ]);
  const summary = networkFeedbackSummary(
    checks,
    checks.map(() => "ignored")
  );
  expect(summary).toMatchObject({
    unverifiedEvents: 7,
    expiredEvents: 1,
    tooOldEvents: 1,
    audienceMismatches: 1,
    invalidEvents: 4,
    interruptedVerifications: 0,
    unknownVerificationErrors: 0,
    ignored: 7,
  });
  expect(JSON.stringify(summary)).not.toContain("private");
});

test("only explicit interruptions receive a transient classification", () => {
  const checks = [
    new DOMException("private-message", "AbortError"),
    new DOMException("private-message", "TimeoutError"),
    new Error("private-message"),
    { code: "ERR_JWT_EXPIRED", claim: "exp", message: "private-message" },
    null,
  ].map(verificationFailure);
  const summary = networkFeedbackSummary(
    checks,
    checks.map(() => "ignored")
  );
  expect(summary).toMatchObject({
    interruptedVerifications: 2,
    unknownVerificationErrors: 3,
    unverifiedEvents: 5,
    expiredEvents: 0,
    ignored: 5,
  });
  expect(JSON.stringify(summary)).not.toContain("private");
});
