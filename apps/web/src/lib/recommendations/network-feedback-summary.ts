import { errors } from "jose";
import { z } from "zod";

type VerificationFailure =
  | "expired"
  | "tooOld"
  | "wrongAudience"
  | "invalid"
  | "interrupted"
  | "unverified";

// Count only the verifier's first failure. Never decode a rejected observation.
export function verificationFailure(error: unknown): VerificationFailure {
  if (error instanceof errors.JWTExpired) {
    if (error.claim === "exp") {
      return "expired";
    }
    if (error.claim === "iat") {
      return "tooOld";
    }
    return "unverified";
  }
  if (error instanceof errors.JWTClaimValidationFailed) {
    return error.claim === "aud" && error.reason === "check_failed"
      ? "wrongAudience"
      : "invalid";
  }
  if (
    error instanceof errors.JWTInvalid ||
    error instanceof errors.JWSInvalid ||
    error instanceof errors.JWSSignatureVerificationFailed ||
    error instanceof errors.JOSEAlgNotAllowed ||
    error instanceof errors.JOSENotSupported ||
    error instanceof z.ZodError
  ) {
    return "invalid";
  }
  if (
    error instanceof DOMException &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  ) {
    return "interrupted";
  }
  return "unverified";
}

export type Verification =
  | "unsupported"
  | "shortDwell"
  | VerificationFailure
  | "stale"
  | "external"
  | "native";

export type FeedbackOutcome = "accepted" | "ignored" | "unchanged" | "retry";

// Never include tokens, supplied event names or reader attributes in diagnostics.
export function networkFeedbackSummary(
  checks: readonly Verification[],
  outcomes: readonly FeedbackOutcome[]
) {
  const reasons = {
    unsupported: 0,
    shortDwell: 0,
    expired: 0,
    tooOld: 0,
    wrongAudience: 0,
    invalid: 0,
    interrupted: 0,
    unverified: 0,
    stale: 0,
    external: 0,
    native: 0,
  };
  for (const reason of checks) {
    reasons[reason] += 1;
  }
  const results = { accepted: 0, ignored: 0, unchanged: 0, retry: 0 };
  for (const result of outcomes) {
    results[result] += 1;
  }
  return {
    unsupportedEvents: reasons.unsupported,
    shortDwells: reasons.shortDwell,
    unverifiedEvents:
      reasons.expired +
      reasons.tooOld +
      reasons.wrongAudience +
      reasons.invalid +
      reasons.interrupted +
      reasons.unverified,
    expiredEvents: reasons.expired,
    tooOldEvents: reasons.tooOld,
    audienceMismatches: reasons.wrongAudience,
    invalidEvents: reasons.invalid,
    interruptedVerifications: reasons.interrupted,
    unknownVerificationErrors: reasons.unverified,
    staleEvents: reasons.stale,
    verifiedExternal: reasons.external,
    verifiedNative: reasons.native,
    attempts: outcomes.length,
    accepted: results.accepted,
    ignored: results.ignored,
    unchanged: results.unchanged,
    retries: results.retry,
  };
}
