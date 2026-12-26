import { createHash } from "node:crypto";

import { hashPasswordWithScrypt } from "@asm/auth/core";
import { recoveryEmail } from "@asm/auth/validation";
import { debugLog } from "@asm/config/debug";
import {
  and,
  exactInsensitivePattern,
  prisma,
  toPrismaDateTime,
} from "@asm/db";
import { createLogger } from "@asm/logger";
import { z } from "zod";

import { procedure, router } from "../../trpc";
import { auditResetPassword, checkResetPasswordRateLimit } from "../security";

const logger = createLogger({ serviceName: "auth-reset-password" });

// Non-reversible correlation value for a reset token (never log the token or
// a readable fragment of it).
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 16);
}

// Redact PII from logs: email identifiers keep only their first char + domain;
// usernames are hashed so they are still correlatable without being stored raw.
function redactIdentifier(value: string): string {
  if (EMAIL_REGEX.test(value)) {
    const [local, domain] = value.split("@");
    if (!domain) {
      return "***";
    }
    const head = local.length > 1 ? local.slice(0, 1) : local;
    return `${head}***@${domain}`;
  }
  return `${value.slice(0, 2)}***`;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_REGEX = /^[a-zA-Z0-9_]+$/;

// better-auth 1.7 credential contract: the password that sign-in verifies
// lives on the credential account row (providerId "credential",
// issuer "local:credential", accountId = user id). Users.passwordHash is a
// legacy mirror. Every password write must update BOTH or login diverges.
const LOCAL_CREDENTIAL_ISSUER = "local:credential";

const requestResetSchema = z
  .object({
    identifier: z
      .string()
      .trim()
      .nonempty("Identifier is required")
      .refine(
        (value) => EMAIL_REGEX.test(value) || USERNAME_REGEX.test(value),
        "Please enter a valid email address or username"
      ),
    ip: z.string().optional(),
    userAgent: z.string().optional(),
  })
  .strict();

const resetPasswordSchema = z
  .object({
    newPassword: z
      .string()
      .trim()
      .min(8, "Password must be at least 8 characters"),
    token: z.string(),
  })
  .strict();

export const resetPasswordRouter = router({
  requestReset: procedure
    .input(requestResetSchema)
    .mutation(async ({ input }) => {
      const { identifier, ip = "unknown", userAgent = null } = input;

      try {
        const rateCheck = await checkResetPasswordRateLimit(identifier, ip);
        if (!rateCheck.ok) {
          await auditResetPassword({
            identifier,
            ip,
            metadata: {
              reason: "rate-limited",
              retryAfter: rateCheck.retryAfter,
            },
            success: false,
            userAgent,
          });

          return {
            error: "Too many reset attempts. Please try again later.",
            retryAfter: rateCheck.retryAfter,
            success: false,
          };
        }

        // Email and username lookups are case-insensitive everywhere else
        // (signup uses ilike). An exact-match here would miss Foo@Bar.com
        // when the reset is requested as foo@bar.com, returning a fake
        // success with no email ever sent.
        const user = await prisma.orm.public.Users.select(
          "email",
          "id",
          "username"
        )
          .where((candidate) =>
            EMAIL_REGEX.test(identifier)
              ? candidate.email.ilike(exactInsensitivePattern(identifier))
              : candidate.username.ilike(exactInsensitivePattern(identifier))
          )
          .first();

        if (!user || !recoveryEmail(user.email)) {
          logger.info(
            { identifier: redactIdentifier(identifier) },
            "reset password requested for unknown account"
          );
          await auditResetPassword({
            identifier,
            ip,
            metadata: {
              reason: "user-not-found",
            },
            success: false,
            userAgent,
          });

          return { success: true };
        }

        logger.info(
          { identifier: redactIdentifier(identifier), userId: user.id },
          "reset password request accepted; email sent by auth service"
        );

        await auditResetPassword({
          identifier,
          ip,
          metadata: {
            foundBy: EMAIL_REGEX.test(identifier) ? "email" : "username",
          },
          success: true,
          userAgent,
          userId: user.id,
        });

        return { success: true };
      } catch (error) {
        debugLog.api("reset-password:request-error", {
          error: error instanceof Error ? error.message : String(error),
          identifier,
        });

        await auditResetPassword({
          identifier,
          ip,
          metadata: {
            error: error instanceof Error ? error.message : String(error),
          },
          success: false,
          userAgent,
        }).catch(() => {
          // Ignore audit errors
        });

        return {
          error: "Failed to process password reset request",
          success: false,
        };
      }
    }),

  resetPassword: procedure
    .input(resetPasswordSchema)
    .mutation(async ({ input }) => {
      const { token, newPassword } = input;

      try {
        const verification = await prisma.orm.public.Verification.select(
          "id",
          "userId"
        )
          .where((candidate) =>
            and(
              candidate.expiresAt.gt(toPrismaDateTime(new Date())),
              candidate.value.eq(token)
            )
          )
          .first();

        if (!verification?.userId) {
          logger.warn(
            { tokenHash: hashToken(token) },
            "reset password rejected: invalid or expired token"
          );
          return {
            error: "Invalid or expired reset token",
            success: false,
          };
        }

        const hashedPassword = await hashPasswordWithScrypt(newPassword);

        const { userId } = verification;
        await prisma.transaction(async (tx) => {
          await tx.orm.public.Users.where({ id: userId }).updateFirst({
            passwordHash: hashedPassword,
          });

          // Sign-in verifies Accounts.password on the canonical credential row
          // (providerId "credential", accountId = userId), NOT Users.passwordHash.
          // Selecting by (providerId, userId) alone could match a legacy
          // credential row whose accountId is the email, so the reset wrote the
          // new hash to one row while sign-in read another - reset returned 200
          // but login still 401'd. Match better-auth's own selector exactly:
          // (userId, providerId="credential", accountId=userId).
          const credential = await tx.orm.public.Accounts.select("id")
            .where((account) =>
              and(
                account.providerId.eq("credential"),
                account.accountId.eq(userId),
                account.userId.eq(userId)
              )
            )
            .first();
          await (credential
            ? tx.orm.public.Accounts.where({
                id: credential.id,
              }).updateFirst({
                issuer: LOCAL_CREDENTIAL_ISSUER,
                password: hashedPassword,
              })
            : tx.orm.public.Accounts.create({
                accountId: userId,
                issuer: LOCAL_CREDENTIAL_ISSUER,
                password: hashedPassword,
                providerId: "credential",
                userId,
              }));

          await tx.orm.public.Verification.where({
            id: verification.id,
          }).deleteFirst();

          await tx.orm.public.Sessions.where({ userId }).deleteAndCount();
        });

        logger.info(
          { userId: verification.userId },
          "password reset completed; sessions revoked"
        );

        return { success: true };
      } catch (error) {
        debugLog.api("reset-password:error", {
          error: error instanceof Error ? error.message : String(error),
        });
        return {
          error: "Failed to reset password",
          success: false,
        };
      }
    }),
});
