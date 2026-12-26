import { fromPrismaDateTime, prisma } from "@asm/db";
import { connection } from "next/server";
import type { NextRequest } from "next/server";

import { requestPasswordReset } from "@/app/(auth)/reset-password/server-actions";
import {
  checkResetPasswordToken,
  resetPasswordTokenIdentifier,
} from "@/lib/auth/reset-password-token";

// Mobile-facing twin of the web reset form's server action. The native client
// cannot invoke a Server Action, so this exposes the same audited flow
// (username→email resolution, the tRPC audit, the better-auth reset endpoint)
// over a plain POST. It deliberately never reveals whether an account exists.
export async function POST(req: NextRequest) {
  const body: unknown = await req.json().catch(() => {
    /* empty */
  });
  const identifier =
    typeof body === "object" && body !== null && "identifier" in body
      ? (body as { identifier?: unknown }).identifier
      : undefined;

  if (typeof identifier !== "string" || identifier.trim().length === 0) {
    return Response.json(
      { error: "Enter your username or email", success: false },
      { status: 400 }
    );
  }

  try {
    const result = await requestPasswordReset({
      identifier: identifier.trim(),
    });
    return Response.json(result, { status: result.success ? 200 : 400 });
  } catch (error) {
    console.error("Password reset request error:", error);
    return Response.json(
      { error: "Couldn't send the reset email, try again?", success: false },
      { status: 500 }
    );
  }
}

// Better-auth stores password reset tokens in the verification table under a
// `reset-password:{token}` identifier. Validate the token against that row so
// the confirm form accepts links issued by the auth service's
// /request-password-reset flow (the legacy PasswordResetToken model is unused
// and would reject every valid link). The decision itself lives in
// @/lib/auth/reset-password-token so it is testable without a request scope.
export async function GET(req: NextRequest) {
  // A reset token is a single-use secret looked up per request, so this can
  // never be prerendered or cached. The claim also keeps the Prisma read out of
  // the prerender: Prisma 8 stamps each query with a crypto.randomUUID() plan
  // id, and Cache Components fails a prerender that touches an uncached value.
  await connection();

  try {
    const token = req.nextUrl.searchParams.get("token");

    if (!token) {
      return Response.json(
        { error: "Invalid token" },
        {
          headers: { "Content-Type": "application/json" },
          status: 400,
        }
      );
    }

    const resetToken = await prisma.orm.public.Verification.where({
      identifier: resetPasswordTokenIdentifier(token),
    }).first();

    const check = checkResetPasswordToken({
      storedExpiresAt: resetToken
        ? fromPrismaDateTime(resetToken.expiresAt)
        : null,
      token,
    });

    if (check.kind === "expired" && resetToken) {
      await prisma.orm.public.Verification.where({
        id: resetToken.id,
      }).deleteFirst();

      return Response.json(
        { error: "Token expired" },
        {
          headers: { "Content-Type": "application/json" },
          status: 400,
        }
      );
    }

    if (check.kind === "unknown-token") {
      return Response.json(
        { error: "Token not found" },
        {
          headers: { "Content-Type": "application/json" },
          status: 404,
        }
      );
    }

    return Response.json(
      { valid: true },
      {
        headers: { "Content-Type": "application/json" },
        status: 200,
      }
    );
  } catch (error) {
    console.error("Reset token verification error:", error);
    return Response.json(
      { error: "Invalid token" },
      {
        headers: { "Content-Type": "application/json" },
        status: 400,
      }
    );
  }
}
