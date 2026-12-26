import { randomUUID } from "node:crypto";

import { validateEmailAdvanced } from "@asm/auth";
import {
  assertPasswordNotPwned,
  hashPassword,
  PasswordSafetyError,
} from "@asm/auth/core";
import { debugLog } from "@asm/config/debug";
import {
  and,
  fromPrismaDateTime,
  accountDeletionClaimIsHeld,
  isReservedUsername,
  prisma,
  stateRedis as redis,
  toPrismaDateTime,
} from "@asm/db";
import { createLogger, getTelemetryApi } from "@asm/logger";
import { SpanStatusCode } from "@opentelemetry/api";
import type { Attributes } from "@opentelemetry/api";
import { symmetricEncrypt, symmetricDecrypt } from "better-auth/crypto";
import { z } from "zod";

import { auth } from "@/auth/config";
import { sendVerificationOTP } from "@/email/service";
import { getClientIpFromHeaders } from "@/security/client-ip";

import { procedure, router } from "../../trpc";
import { emailRouter } from "../email";

const logger = createLogger({ serviceName: "auth-signup" });

const { tracer } = getTelemetryApi();

// tRPC procedures here are synchronous chains, so a scoped span helper keeps
// the account-provisioning step observable without restructuring the router:
// exceptions are recorded and the span always closes.
async function withSignupSpan<T>(
  name: string,
  attributes: Attributes,
  fn: () => Promise<T>
): Promise<T> {
  const span = tracer.startSpan(name, { attributes });
  try {
    const result = await fn();
    span.end();
    return result;
  } catch (error) {
    span.recordException(
      error instanceof Error ? error : new Error(String(error))
    );
    span.setStatus({ code: SpanStatusCode.ERROR });
    span.end();
    throw error;
  }
}

async function createSignupUser(data: {
  displayName: string;
  email: string;
  passwordHash: string;
  username: string;
}) {
  return await prisma.transaction(async (transaction) => {
    if (
      await accountDeletionClaimIsHeld(transaction, [
        { kind: "email", value: data.email },
        { kind: "username", value: data.username },
      ])
    ) {
      return null;
    }
    return await transaction.orm.public.Users.select("id").create({
      displayName: data.displayName,
      displayUsername: data.username,
      email: data.email,
      emailVerified: true,
      emailVerifiedAt: toPrismaDateTime(new Date()),
      passwordHash: data.passwordHash,
      role: "user",
      username: data.username,
    });
  });
}

const PENDING_PREFIX = "pending-signup:";

// better-auth 1.7 mints local (non-OAuth) accounts with this synthetic issuer
// (see @better-auth/core/db createLocalAccountIssuer). Sign-in resolves the
// credential account by (userId, providerId="credential", issuer) - rows with
// any other issuer are invisible to authentication.
const LOCAL_CREDENTIAL_ISSUER = "local:credential";

// Redact the local part of an email in logs (keep the domain for correlation).
function redactEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) {
    return email.length > 2 ? `${email.slice(0, 1)}***` : "***";
  }
  const head = local.length > 1 ? local.slice(0, 1) : local;
  return `${head}***@${domain}`;
}
const PENDING_TTL_SECONDS = 60 * 60 * 2;
const RATE_PREFIX = "rate:signup:";
const RATE_GLOBAL_WINDOW_SECONDS = 60 * 15;
const RATE_GLOBAL_MAX_ATTEMPTS = 8;
const RATE_ACTION_WINDOW_SECONDS = 60 * 5;
const RATE_MAX_START_PER_WINDOW = 6;
const RATE_MAX_RESEND_PER_WINDOW = 3;
// Verify is the OTP brute-force surface: a 6-digit space (10^6) must never
// allow sustained guessing. A tight per-email+per-IP cap plus a hard lockout
// (below) bounds a window to a handful of attempts.
const RATE_MAX_VERIFY_PER_WINDOW = 5;
// Failed attempts per email before the code is consumed and further guesses
// are rejected without touching the database.
const VERIFY_MAX_FAILURES_PER_EMAIL = 5;
const VERIFY_FAILURE_WINDOW_SECONDS = 60 * 10;
const RATE_CREATION_WINDOW_SECONDS = 60 * 60;
const RATE_MAX_CREATIONS_PER_WINDOW = 3;

async function cleanupExpiredVerifications(): Promise<void> {
  try {
    const count = await prisma.orm.public.Verification.where((verification) =>
      verification.expiresAt.lt(toPrismaDateTime(new Date()))
    ).deleteAndCount();
    if (count > 0) {
      debugLog.api("cleanup:expired-verifications", { count });
      console.log(`Cleaned up ${count} expired verification records`);
    }
  } catch (error) {
    console.error("Failed to cleanup expired verifications:", error);
  }
}

async function consumeVerificationCodes(emailLower: string): Promise<void> {
  try {
    const betterAuthIdentifier = `email-verification-otp-${emailLower}`;
    await Promise.all([
      prisma.orm.public.Verification.where((verification) =>
        verification.identifier.eq(betterAuthIdentifier)
      ).deleteAndCount(),
      prisma.orm.public.Verification.where((verification) =>
        verification.identifier.eq(emailLower)
      ).deleteAndCount(),
    ]);
    debugLog.api("verifyEmailOtp:codes-consumed", {
      email: redactEmail(emailLower),
    });
  } catch (cleanupError) {
    console.error("Failed to consume OTP records:", cleanupError);
  }
}

// Atomically increments the per-email failure counter and returns the new
// count. A plain read-then-write loses updates when wrong guesses overlap,
// letting more guesses through than the budget allows; INCR + EXPIRE in one
// pipeline keeps the count exact under concurrency.
async function countVerifyFailure(emailLower: string): Promise<number> {
  const key = `${RATE_PREFIX}verifyfail:${emailLower}`;
  try {
    const multi = redis.multi();
    multi.incr(key);
    multi.expire(key, VERIFY_FAILURE_WINDOW_SECONDS);
    const results = await multi.exec();
    if (!results) {
      return 1;
    }
    return Number(results[0]?.[1] ?? 1);
  } catch (error) {
    debugLog.api("verifyEmailOtp:fail-counter-error", {
      email: redactEmail(emailLower),
      error: String(error),
    });
    // Fail open on counter errors; the request-level verify rate limit still
    // bounds guessing.
    return 1;
  }
}

async function clearVerifyFailures(emailLower: string): Promise<void> {
  try {
    await redis.del(`${RATE_PREFIX}verifyfail:${emailLower}`);
  } catch {
    // Non-fatal
  }
}

// Returns "valid" for a correct code, "invalid" for a wrong or expired code
// and "locked" when the per-email failure budget is exhausted (the code is
// consumed so a resend is required). Wrong guesses only count against the
// budget when a live code actually exists for the email, so an anonymous
// caller cannot freeze a pending signup with random guesses.
async function verifyEmailOtp(
  emailLower: string,
  otp: string
): Promise<"valid" | "invalid" | "locked"> {
  const failKey = `${RATE_PREFIX}verifyfail:${emailLower}`;
  try {
    const failures = Number((await redis.get(failKey)) ?? 0);
    if (failures >= VERIFY_MAX_FAILURES_PER_EMAIL) {
      await consumeVerificationCodes(emailLower);
      debugLog.api("verifyEmailOtp:locked", {
        email: redactEmail(emailLower),
      });
      return "locked";
    }
  } catch {
    // Fail-open on counter errors: the request-level verify rate limit still
    // bounds guessing.
  }

  const betterAuthIdentifier = `email-verification-otp-${emailLower}`;
  try {
    await prisma.orm.public.Verification.where((verification) =>
      and(
        verification.expiresAt.lt(toPrismaDateTime(new Date())),
        verification.identifier.eq(betterAuthIdentifier)
      )
    ).deleteAndCount();
  } catch (cleanupError) {
    console.error("Failed to cleanup expired OTPs:", cleanupError);
  }

  const allVerifications = await prisma.orm.public.Verification.select(
    "expiresAt",
    "id",
    "identifier",
    "value"
  )
    .where((verification) =>
      and(
        verification.expiresAt.gte(toPrismaDateTime(new Date())),
        verification.identifier.eq(betterAuthIdentifier)
      )
    )
    .all();

  debugLog.api("verifyEmailOtp:lookup", {
    email: redactEmail(emailLower),
    recordCount: allVerifications.length,
  });

  const v = allVerifications.find((record) => {
    const [storedOtp] = record.value.split(":");
    return storedOtp === otp;
  });

  if (!v) {
    // Never log the guessed OTP or the raw address.
    debugLog.api("verifyEmailOtp:not-found", {
      email: redactEmail(emailLower),
    });
    // Only count a failure when a live code existed for this email, so a
    // caller cannot freeze a pending signup with random guesses. The counter
    // increment is atomic; once the budget is exhausted the code is consumed.
    if (allVerifications.length > 0) {
      const failures = await countVerifyFailure(emailLower);
      if (failures >= VERIFY_MAX_FAILURES_PER_EMAIL) {
        await consumeVerificationCodes(emailLower);
      }
    }
    return "invalid";
  }

  const expiresAt = fromPrismaDateTime(v.expiresAt);
  if (expiresAt < new Date()) {
    debugLog.api("verifyEmailOtp:expired", {
      email: redactEmail(emailLower),
      expiresAt,
    });
    return "invalid";
  }

  await clearVerifyFailures(emailLower);
  // Never log the OTP itself.
  debugLog.api("verifyEmailOtp:valid", { email: redactEmail(emailLower) });
  return "valid";
}

/**
 * Generate and send a signup verification OTP. The signup flow stores a
 * pending signup in Redis before the DB user exists, but Better Auth's
 * /email-otp/send-verification-otp silently skips sending when the user
 * is not found in the database. Instead, create the OTP with the
 * server-only createVerificationOTP (which stores it in the verification
 * table in Better Auth's format) and send it via Resend directly.
 */
async function sendSignupVerificationOTP(email: string): Promise<boolean> {
  try {
    const otp = await auth.api.createVerificationOTP({
      body: {
        email,
        type: "email-verification",
      },
    });

    const result = await sendVerificationOTP(email, otp);
    debugLog.api("sendSignupVerificationOTP:result", {
      email: redactEmail(email),
      error: result.error,
      success: result.success,
    });
    logger.info(
      {
        email: redactEmail(email),
        error: result.error,
        success: result.success,
      },
      "signup verification otp"
    );

    return result.success;
  } catch (otpError) {
    debugLog.api("sendSignupVerificationOTP:error", {
      email: redactEmail(email),
      error: otpError instanceof Error ? otpError.message : String(otpError),
    });
    logger.error(
      {
        email: redactEmail(email),
        error: otpError instanceof Error ? otpError.message : String(otpError),
      },
      "signup verification otp failed"
    );
    return false;
  }
}

// Shared trusted-ingress policy: cf-connecting-ip first (Cloudflare always
// overwrites it), then the LAST x-forwarded-for entry, which the web app sets
// from its own trusted ingress. Client-supplied leading XFF entries are never
// trusted, so a caller cannot rotate them to evade per-IP budgets.
function getIpFromHeaders(headers: Headers | undefined): string {
  return getClientIpFromHeaders(headers);
}

async function getPendingSignupData(input: {
  token?: string;
  email?: string;
  otp?: string;
  otpVerified?: boolean;
}): Promise<{ data: PendingSignup | null; key: string | null }> {
  if (!input.token) {
    return { data: null, key: null };
  }

  const key = `${PENDING_PREFIX}${input.token}`;
  const raw = await redis.get(key);
  debugLog.api("pendingSignupVerify:redis-get", { found: Boolean(raw) });
  if (!raw) {
    return { data: null, key: null };
  }

  try {
    const data = JSON.parse(raw) as PendingSignup;
    return { data, key };
  } catch {
    debugLog.api("pendingSignupVerify:parse-error");
    return { data: null, key: null };
  }
}

async function checkRateLimit(
  kind: "start" | "resend" | "verify" | "create",
  ip: string,
  emailLower: string
): Promise<{ allowed: boolean; remaining: number; resetTime: number }> {
  const now = Math.floor(Date.now() / 1000);
  const globalIpKey = `${RATE_PREFIX}global:ip:${ip}`;
  const globalEmailKey = `${RATE_PREFIX}global:email:${emailLower}`;
  const actionIpKey = `${RATE_PREFIX}${kind}:ip:${ip}`;
  const actionEmailKey = `${RATE_PREFIX}${kind}:email:${emailLower}`;

  try {
    const multi = redis.multi();
    multi.incr(globalIpKey);
    multi.expire(globalIpKey, RATE_GLOBAL_WINDOW_SECONDS);
    multi.incr(globalEmailKey);
    multi.expire(globalEmailKey, RATE_GLOBAL_WINDOW_SECONDS);
    multi.incr(actionIpKey);
    multi.expire(actionIpKey, RATE_ACTION_WINDOW_SECONDS);
    multi.incr(actionEmailKey);
    multi.expire(actionEmailKey, RATE_ACTION_WINDOW_SECONDS);
    multi.ttl(globalIpKey);

    const results = await multi.exec();

    if (!results) {
      debugLog.api("rate:redis-error", { emailLower, ip, kind });
      return { allowed: false, remaining: 0, resetTime: now + 60 };
    }

    const globalIpCount = Number(results[0]?.[1] ?? 0);
    const globalEmailCount = Number(results[2]?.[1] ?? 0);
    const actionIpCount = Number(results[4]?.[1] ?? 0);
    const actionEmailCount = Number(results[6]?.[1] ?? 0);
    const ttl = Number(results[8]?.[1] ?? RATE_GLOBAL_WINDOW_SECONDS);
    const globalIpAllowed = globalIpCount <= RATE_GLOBAL_MAX_ATTEMPTS;
    const globalEmailAllowed = globalEmailCount <= RATE_GLOBAL_MAX_ATTEMPTS;

    if (!(globalIpAllowed && globalEmailAllowed)) {
      const resetTime = now + ttl;
      debugLog.api(`rate:global-exceeded:${kind}`, {
        emailLower,
        globalEmailCount,
        globalIpCount,
        ip,
        resetTime,
      });
      return { allowed: false, remaining: 0, resetTime };
    }

    let actionMax = RATE_MAX_RESEND_PER_WINDOW;
    if (kind === "start") {
      actionMax = RATE_MAX_START_PER_WINDOW;
    } else if (kind === "verify") {
      actionMax = RATE_MAX_VERIFY_PER_WINDOW;
    }
    const actionIpAllowed = actionIpCount <= actionMax;
    const actionEmailAllowed = actionEmailCount <= actionMax;

    if (!(actionIpAllowed && actionEmailAllowed)) {
      const resetTime = now + RATE_ACTION_WINDOW_SECONDS;
      debugLog.api(`rate:action-exceeded:${kind}`, {
        actionEmailCount,
        actionIpCount,
        emailLower,
        ip,
        resetTime,
      });
      return { allowed: false, remaining: 0, resetTime };
    }

    const globalRemaining = Math.max(
      0,
      RATE_GLOBAL_MAX_ATTEMPTS - Math.max(globalIpCount, globalEmailCount)
    );
    const actionRemaining = Math.max(
      0,
      actionMax - Math.max(actionIpCount, actionEmailCount)
    );
    const remaining = Math.min(globalRemaining, actionRemaining);

    debugLog.api(`rate:allowed:${kind}`, {
      actionEmailCount,
      actionIpCount,
      emailLower,
      globalEmailCount,
      globalIpCount,
      ip,
      remaining,
    });

    return { allowed: true, remaining, resetTime: now + ttl };
  } catch (error) {
    debugLog.api("rate:error", { emailLower, error: String(error), ip, kind });
    return { allowed: false, remaining: 0, resetTime: now + 60 };
  }
}

async function checkAccountCreationRateLimit(
  ip: string,
  emailLower: string
): Promise<{ allowed: boolean; remaining: number; resetTime: number }> {
  const now = Math.floor(Date.now() / 1000);

  const ipKey = `${RATE_PREFIX}creation:ip:${ip}`;
  const emailKey = `${RATE_PREFIX}creation:email:${emailLower}`;

  try {
    const multi = redis.multi();
    multi.incr(ipKey);
    multi.expire(ipKey, RATE_CREATION_WINDOW_SECONDS);
    multi.incr(emailKey);
    multi.expire(emailKey, RATE_CREATION_WINDOW_SECONDS);
    multi.ttl(ipKey);

    const results = await multi.exec();

    if (!results) {
      return { allowed: false, remaining: 0, resetTime: now + 60 };
    }

    const ipCount = Number(results[0]?.[1] ?? 0);
    const emailCount = Number(results[2]?.[1] ?? 0);
    const ttl = Number(results[4]?.[1] ?? RATE_CREATION_WINDOW_SECONDS);

    const ipAllowed = ipCount <= RATE_MAX_CREATIONS_PER_WINDOW;
    const emailAllowed = emailCount <= RATE_MAX_CREATIONS_PER_WINDOW;

    if (!(ipAllowed && emailAllowed)) {
      const resetTime = now + ttl;
      debugLog.api("rate:creation-exceeded", {
        emailCount,
        emailLower,
        ip,
        ipCount,
        resetTime,
      });
      return { allowed: false, remaining: 0, resetTime };
    }

    const remaining = Math.max(
      0,
      RATE_MAX_CREATIONS_PER_WINDOW - Math.max(ipCount, emailCount)
    );
    return { allowed: true, remaining, resetTime: now + ttl };
  } catch (error) {
    debugLog.api("rate:creation-error", {
      emailLower,
      error: String(error),
      ip,
    });
    return { allowed: false, remaining: 0, resetTime: now + 60 };
  }
}

interface ExistingSignupUser {
  email: string | null;
  id: string;
  passwordHash: string | null;
  username: string;
}

async function findExistingSignupUser(
  emailLower: string,
  username: string
): Promise<ExistingSignupUser | null> {
  const [emailMatch, usernameMatch] = await Promise.all([
    prisma.orm.public.Users.select("email", "id", "passwordHash", "username")
      .where((user) => user.email.ilike(emailLower))
      .first(),
    prisma.orm.public.Users.select("email", "id", "passwordHash", "username")
      .where((user) => user.username.ilike(username))
      .first(),
  ]);
  return emailMatch ?? usernameMatch;
}

function userExistsResponse() {
  return {
    error: "user-exists",
    message:
      "An account with this email or username already exists. Try logging in or use Forgot Password.",
    success: false,
  } as const;
}

async function writePendingSignup(
  token: string,
  payload: PendingSignup
): Promise<void> {
  const key = `${PENDING_PREFIX}${token}`;
  const emailKey = `${PENDING_PREFIX}email:${payload.email.toLowerCase()}`;
  await redis.set(key, JSON.stringify(payload), "EX", PENDING_TTL_SECONDS);
  await redis.set(emailKey, token, "EX", PENDING_TTL_SECONDS);
  debugLog.api("pending:redis-set", {
    emailKey,
    key,
    ttl: PENDING_TTL_SECONDS,
  });
}

async function _sendVerificationEmailSafe(
  email: string,
  token: string
): Promise<void> {
  try {
    const { sendVerificationEmail } = await import("@/email/service");
    await sendVerificationEmail(email, token);
    debugLog.api("pending:email-sent");
  } catch (error) {
    debugLog.api("pending:email-send-fallback", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

interface PendingSignup {
  displayName: string;
  email: string;
  password?: string;
  encryptedPassword?: string;
  passwordHash: string;
  username: string;
}

// Only verification links need a password for automatic sign-in. A key
// rotation can expire that convenience without invalidating the account.
async function linkPassword(data: PendingSignup) {
  if (!data.encryptedPassword) {
    return data.password;
  }
  try {
    const { secretConfig } = await auth.$context;
    const value = await symmetricDecrypt({
      key: secretConfig,
      data: data.encryptedPassword,
    });
    return z
      .object({
        purpose: z.literal("signup-link"),
        email: z.literal(data.email),
        password: z.string(),
      })
      .parse(JSON.parse(value)).password;
  } catch {
    // The verified user can still sign in manually.
  }
}

export const signupRouter = router({
  email: emailRouter,

  pendingSignupResend: procedure
    .input(z.object({ email: z.string().email() }))
    .mutation(async ({ input, ctx }) => {
      debugLog.api("pendingSignupResend:begin", {
        email: redactEmail(input.email),
      });
      const ip = getIpFromHeaders(ctx?.req?.headers as Headers | undefined);
      const rateCheck = await checkRateLimit(
        "resend",
        ip,
        input.email.toLowerCase()
      );
      if (!rateCheck.allowed) {
        return {
          error: "rate-limited",
          remaining: rateCheck.remaining,
          resetTime: rateCheck.resetTime,
          success: false,
        } as const;
      }
      const emailKey = `${PENDING_PREFIX}email:${input.email.toLowerCase()}`;
      const token = await redis.get(emailKey);
      debugLog.api("pendingSignupResend:lookup", { found: Boolean(token) });
      if (!token) {
        // Uniform response: whether or not a pending signup exists, the caller
        // sees success so the endpoint cannot be used as an existence oracle.
        return { success: true } as const;
      }
      try {
        const otpSent = await sendSignupVerificationOTP(input.email);

        if (!otpSent) {
          throw new Error("OTP send failed");
        }

        debugLog.api("pendingSignupResend:otp-sent");
      } catch (otpError) {
        debugLog.api("pendingSignupResend:otp-error", {
          error:
            otpError instanceof Error ? otpError.message : String(otpError),
        });
        try {
          const { sendVerificationEmail } = await import("@/email/service");
          await sendVerificationEmail(input.email, token);
          debugLog.api("pendingSignupResend:fallback-email-sent");
        } catch (emailError) {
          console.error("pendingSignupResend:email-error", emailError);
        }
      }
      return { success: true } as const;
    }),

  pendingSignupSendLink: procedure
    .input(z.object({ email: z.string().email() }))
    .mutation(async ({ input, ctx }) => {
      debugLog.api("pendingSignupSendLink:begin", {
        email: redactEmail(input.email),
      });
      const emailLower = input.email.toLowerCase();

      const reqHeaders = ctx?.req?.headers as Headers | undefined;
      const ip = getClientIpFromHeaders(reqHeaders);
      const rateCheck = await checkRateLimit("resend", ip, emailLower);
      if (!rateCheck.allowed) {
        return {
          error: "rate-limited",
          remaining: rateCheck.remaining,
          resetTime: rateCheck.resetTime,
          success: false,
        } as const;
      }

      const emailKey = `${PENDING_PREFIX}email:${emailLower}`;
      const token = await redis.get(emailKey);
      if (!token) {
        // Uniform response: never reveal whether a pending signup exists.
        return { success: true } as const;
      }
      try {
        await _sendVerificationEmailSafe(emailLower, token);
        debugLog.api("pendingSignupSendLink:sent");
        return { success: true } as const;
      } catch (error) {
        debugLog.api("pendingSignupSendLink:error", {
          message: error instanceof Error ? error.message : String(error),
        });
        return { error: "server-error", success: false } as const;
      }
    }),

  pendingSignupStart: procedure
    .input(
      z.object({
        // Angle brackets are rejected at the gate: displayName flows into
        // SEO/JSON-LD output, and stripping them here keeps parity with the
        // profile-update validation.
        displayName: z
          .string()
          .min(1)
          .max(64)
          .refine((value) => !/[<>]/.test(value), {
            message: "Angle brackets are not allowed",
          }),
        email: z.email(),
        password: z.string().min(8),
        username: z.string().min(3).max(32),
      })
    )
    .mutation(async ({ input, ctx }) => {
      debugLog.api("pendingSignupStart:begin", {
        email: redactEmail(input.email),
        username: input.username,
      });
      try {
        const ip = getIpFromHeaders(ctx?.req?.headers as Headers | undefined);
        const rateCheck = await checkRateLimit(
          "start",
          ip,
          input.email.toLowerCase()
        );
        if (!rateCheck.allowed) {
          return {
            error: "rate-limited",
            remaining: rateCheck.remaining,
            resetTime: rateCheck.resetTime,
            success: false,
          } as const;
        }

        // Cheap local checks first: the "already exists" path must not pay for
        // outbound MX/DNS and HIBP calls before answering.
        const existingUser = await findExistingSignupUser(
          input.email,
          input.username
        );
        debugLog.api("pendingSignupStart:existing", {
          exists: Boolean(existingUser),
          userId: existingUser?.id,
        });
        if (existingUser) {
          return userExistsResponse();
        }

        // Reserved handles (the "zeph" moderation persona) can never be claimed
        // by a real account. Treat them like an existing username so the signup
        // fails with the same "already exists" message instead of revealing the
        // reservation.
        if (
          isReservedUsername(input.username) ||
          (await prisma.transaction((tx) =>
            accountDeletionClaimIsHeld(tx, [
              { kind: "username", value: input.username },
              { kind: "email", value: input.email },
            ])
          ))
        ) {
          return userExistsResponse();
        }

        const [emailValidation] = await Promise.all([
          validateEmailAdvanced(input.email, {
            requireMxRecord: true,
            skipSmtpCheck: true,
          }),
          assertPasswordNotPwned(input.password),
        ]);
        if (!emailValidation.isValid) {
          if (emailValidation.transient) {
            return {
              error: "email-check-unavailable",
              message:
                "We couldn't verify your email domain right now. Please try again shortly.",
              success: false,
            } as const;
          }
          return {
            error: "invalid-email",
            message:
              "Use a non-disposable email address from a domain that can receive email.",
            success: false,
          } as const;
        }

        const creationRateCheck = await checkAccountCreationRateLimit(
          ip,
          input.email.toLowerCase()
        );
        if (!creationRateCheck.allowed) {
          debugLog.api("pendingSignupStart:creation-rate-limited", {
            email: input.email,
            ip,
          });
          return {
            error: "rate-limited",
            remaining: creationRateCheck.remaining,
            resetTime: creationRateCheck.resetTime,
            success: false,
          } as const;
        }

        const hashedPassword = await hashPassword(input.password);
        debugLog.api("pendingSignupStart:hash-done");

        const token = randomUUID();
        const { secretConfig } = await auth.$context;
        const payload: PendingSignup = {
          displayName: input.displayName,
          email: input.email,
          encryptedPassword: await symmetricEncrypt({
            data: JSON.stringify({
              purpose: "signup-link",
              email: input.email,
              password: input.password,
            }),
            key: secretConfig,
          }),
          passwordHash: hashedPassword,
          username: input.username,
        };

        await writePendingSignup(token, payload);

        try {
          const otpSent = await sendSignupVerificationOTP(input.email);

          if (!otpSent) {
            debugLog.api("pendingSignupStart:otp-send-failed", {
              email: input.email,
            });
          }
        } catch (otpError) {
          debugLog.api("pendingSignupStart:otp-error", {
            error:
              otpError instanceof Error ? otpError.message : String(otpError),
          });
          debugLog.api("pendingSignupStart:otp-send-failed", {
            email: input.email,
            error:
              otpError instanceof Error ? otpError.message : String(otpError),
          });
        }

        debugLog.api("pendingSignupStart:done");
        return { requiresEmailVerification: true, success: true } as const;
      } catch (error) {
        if (
          error instanceof PasswordSafetyError &&
          error.reason === "compromised"
        ) {
          return {
            error: "password-compromised",
            message: error.message,
            success: false,
          } as const;
        }
        if (
          error instanceof PasswordSafetyError &&
          error.reason === "unavailable"
        ) {
          return {
            error: "password-safety-check-unavailable",
            message: error.message,
            success: false,
          } as const;
        }
        const message = error instanceof Error ? error.message : String(error);
        debugLog.api("pendingSignupStart:error", { message });
        console.error("pendingSignupStart:error", message);
        return { error: "server-error", success: false } as const;
      }
    }),

  pendingSignupVerify: procedure
    .input(
      z.union([
        z.object({ token: z.string().min(1) }),
        z.object({
          email: z.email(),
          otp: z.string().min(6),
          otpVerified: z.literal(true),
        }),
      ])
    )
    .mutation(async ({ input, ctx }) => {
      debugLog.api("pendingSignupVerify:begin");
      const ip = getIpFromHeaders(ctx?.req?.headers as Headers | undefined);

      if ("otpVerified" in input && input.email && input.otp) {
        debugLog.api("pendingSignupVerify:otp-verification-start");
        void cleanupExpiredVerifications();

        const emailLower = input.email.toLowerCase();
        const rateCheck = await checkRateLimit("verify", ip, emailLower);
        if (!rateCheck.allowed) {
          return {
            error: "rate-limited",
            remaining: rateCheck.remaining,
            resetTime: rateCheck.resetTime,
            success: false,
          } as const;
        }

        const otpStatus = await verifyEmailOtp(emailLower, input.otp);
        if (otpStatus !== "valid") {
          return { error: "invalid-otp", success: false } as const;
        }

        const emailKey = `${PENDING_PREFIX}email:${input.email.toLowerCase()}`;
        const token = await redis.get(emailKey);
        if (!token) {
          return { error: "no-pending-signup", success: false } as const;
        }

        const pendingKey = `${PENDING_PREFIX}${token}`;
        const raw = await redis.get(pendingKey);
        if (!raw) {
          return { error: "no-pending-signup", success: false } as const;
        }

        try {
          const pendingData = JSON.parse(raw) as PendingSignup;

          if (pendingData.email.toLowerCase() !== input.email.toLowerCase()) {
            debugLog.api("pendingSignupVerify:email-mismatch");
            return { error: "invalid-request", success: false } as const;
          }

          const [emailMatch, usernameMatch] = await Promise.all([
            prisma.orm.public.Users.select("id")
              .where((user) => user.email.ilike(pendingData.email))
              .first(),
            prisma.orm.public.Users.select("id")
              .where((user) => user.username.ilike(pendingData.username))
              .first(),
          ]);
          const existing = emailMatch ?? usernameMatch;
          debugLog.api("pendingSignupVerify:existing", {
            exists: Boolean(existing),
          });
          if (existing) {
            await redis.del(pendingKey);
            return { error: "user-exists", success: false } as const;
          }

          try {
            const pendingEmailLower = input.email.toLowerCase();
            const betterAuthIdentifier = `email-verification-otp-${pendingEmailLower}`;
            const cleanupCounts = await Promise.all([
              prisma.orm.public.Verification.where((verification) =>
                verification.identifier.eq(betterAuthIdentifier)
              ).deleteAndCount(),
              prisma.orm.public.Verification.where((verification) =>
                verification.identifier.eq(pendingEmailLower)
              ).deleteAndCount(),
            ]);
            const deletedCount = cleanupCounts.reduce(
              (total, count) => total + count,
              0
            );
            debugLog.api("pendingSignupVerify:otp-cleaned-up", {
              deletedCount,
            });
            console.log(
              `Cleaned up ${deletedCount} OTP records for ${redactEmail(emailLower)}`
            );
          } catch (cleanupError) {
            console.error("Failed to cleanup OTP records:", cleanupError);
            debugLog.api("pendingSignupVerify:otp-cleanup-failed", {
              error:
                cleanupError instanceof Error
                  ? cleanupError.message
                  : String(cleanupError),
            });
          }

          // Reserved handles (the "zeph" moderation persona) can never be
          // claimed, even from a pending signup created before the reservation
          // existed. Clean up the pending key and fail like a taken username.
          if (isReservedUsername(pendingData.username)) {
            await redis.del(pendingKey);
            return { error: "user-exists", success: false } as const;
          }

          const user = await createSignupUser(pendingData);
          if (!user) {
            return { error: "user-exists", success: false } as const;
          }
          debugLog.api("pendingSignupVerify:user-created", { userId: user.id });

          try {
            // better-auth 1.7's credential contract: exactly ONE account row
            // per local identity - providerId "credential", issuer
            // "local:credential", accountId = the user id. The older
            // email-keyed "email" row is gone: sign-in, change-password, and
            // the username plugin all resolve the credential account via
            // (userId, providerId, issuer="local:credential").
            await withSignupSpan(
              "signup.verify.provision-credential-account",
              { "signup.userId": user.id },
              async () => {
                await prisma.orm.public.Accounts.create({
                  accountId: user.id,
                  issuer: LOCAL_CREDENTIAL_ISSUER,
                  password: pendingData.passwordHash,
                  providerId: "credential",
                  userId: user.id,
                });
              }
            );
            debugLog.api("pendingSignupVerify:account-created");
          } catch (error) {
            // Never return success with a user row but no credential account:
            // that orphan passes every "already exists" check yet fails every
            // login with 401. Roll the user back so a retry can recreate both
            // rows atomically, and report a retryable error instead.
            logger.error(
              {
                error: error instanceof Error ? error.message : String(error),
                userId: user.id,
              },
              "credential account provisioning failed - user rolled back"
            );
            debugLog.api("pendingSignupVerify:account-create-error", {
              message: error instanceof Error ? error.message : String(error),
            });
            try {
              await prisma.orm.public.Users.where({
                id: user.id,
              }).deleteFirst();
            } catch (rollbackError) {
              logger.error(
                {
                  error:
                    rollbackError instanceof Error
                      ? rollbackError.message
                      : String(rollbackError),
                  userId: user.id,
                },
                "orphan user rollback failed - manual repair needed"
              );
            }
            return { error: "server-error", success: false } as const;
          }

          await redis.del(pendingKey);
          debugLog.api("pendingSignupVerify:redis-del");

          return {
            email: pendingData.email,
            success: true,
            userId: user.id,
          } as const;
        } catch {
          debugLog.api("pendingSignupVerify:parse-error");
          return { error: "no-pending-signup", success: false } as const;
        }
      }

      const { data, key } = await getPendingSignupData(input);

      if (!(data && key)) {
        const errorType = "invalid-token";
        return { error: errorType, success: false } as const;
      }

      const [emailMatch, usernameMatch] = await Promise.all([
        prisma.orm.public.Users.select("id")
          .where((user) => user.email.ilike(data.email))
          .first(),
        prisma.orm.public.Users.select("id")
          .where((user) => user.username.ilike(data.username))
          .first(),
      ]);
      const existing = emailMatch ?? usernameMatch;
      debugLog.api("pendingSignupVerify:existing", {
        exists: Boolean(existing),
      });
      if (existing) {
        await redis.del(key);
        return { error: "user-exists", success: false } as const;
      }

      // Reserved handles (the "zeph" moderation persona) can never be claimed,
      // even from a pending signup created before the reservation existed.
      // Clean up the pending key and fail like a taken username.
      if (isReservedUsername(data.username)) {
        await redis.del(key);
        return { error: "user-exists", success: false } as const;
      }

      const user = await createSignupUser(data);
      if (!user) {
        return { error: "user-exists", success: false } as const;
      }
      debugLog.api("pendingSignupVerify:user-created", { userId: user.id });

      try {
        // Same 1.7 credential contract as the OTP branch above.
        await withSignupSpan(
          "signup.verify.provision-credential-account",
          { "signup.userId": user.id },
          async () => {
            await prisma.orm.public.Accounts.create({
              accountId: user.id,
              issuer: LOCAL_CREDENTIAL_ISSUER,
              password: data.passwordHash,
              providerId: "credential",
              userId: user.id,
            });
          }
        );
        debugLog.api("pendingSignupVerify:account-created");
      } catch (error) {
        // Same orphan guard as the OTP branch: never report success without
        // the credential row that sign-in actually verifies.
        logger.error(
          {
            error: error instanceof Error ? error.message : String(error),
            userId: user.id,
          },
          "credential account provisioning failed - user rolled back"
        );
        debugLog.api("pendingSignupVerify:account-exists-or-error", {
          message: error instanceof Error ? error.message : String(error),
        });
        try {
          await prisma.orm.public.Users.where({ id: user.id }).deleteFirst();
        } catch (rollbackError) {
          logger.error(
            {
              error:
                rollbackError instanceof Error
                  ? rollbackError.message
                  : String(rollbackError),
              userId: user.id,
            },
            "orphan user rollback failed - manual repair needed"
          );
        }
        return { error: "server-error", success: false } as const;
      }

      await redis.del(key);
      debugLog.api("pendingSignupVerify:redis-del");

      try {
        const emailLower = data.email.toLowerCase();
        const betterAuthIdentifier = `email-verification-otp-${emailLower}`;
        const cleanupCounts = await Promise.all([
          prisma.orm.public.Verification.where((verification) =>
            verification.identifier.eq(betterAuthIdentifier)
          ).deleteAndCount(),
          prisma.orm.public.Verification.where((verification) =>
            verification.identifier.eq(emailLower)
          ).deleteAndCount(),
        ]);
        const deletedCount = cleanupCounts.reduce(
          (total, count) => total + count,
          0
        );
        debugLog.api("pendingSignupVerify:otp-cleaned-up-link-path", {
          deletedCount,
        });
        console.log(
          `Cleaned up ${deletedCount} OTP records for ${redactEmail(emailLower)} (link path)`
        );
      } catch (cleanupError) {
        console.error("Failed to cleanup OTP records:", cleanupError);
        debugLog.api("pendingSignupVerify:otp-cleanup-failed-link-path", {
          error:
            cleanupError instanceof Error
              ? cleanupError.message
              : String(cleanupError),
        });
      }

      return {
        email: data.email,
        password: await linkPassword(data),
        success: true,
        userId: user.id,
      } as const;
    }),
});
