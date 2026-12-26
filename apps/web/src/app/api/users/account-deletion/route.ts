import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

import { hybridSessionStore } from "@asm/auth/core";
import {
  and,
  accountCredentialFingerprint,
  accountDeletionOwnership,
  accountDeletionReservationKey,
  consumeRateLimit,
  prisma,
  requestAccountDeletion,
  publishDenMembershipChanged,
  unreadMessageCache,
  userCache,
} from "@asm/db";
import { z } from "zod";

import { resolveAppOrigin } from "@/lib/auth/auth-internal";
import { getSessionFromApi } from "@/lib/auth/session";

import { digest, privateResponse, receiptCode } from "./receipt";

const confirmation = z.strictObject({
  successors: z
    .record(z.string().max(128), z.string().trim().min(1).max(128))
    .optional(),
  username: z.string().trim().min(1).max(128),
  phrase: z.literal("DELETE MY ACCOUNT"),
  acknowledged: z.literal(true),
  proof: z.string().regex(/^\d{13}\.[a-f0-9-]{36}\.[a-f0-9]{64}$/),
});
const reauthenticate =
  "Sign out and sign back in, then confirm deletion within five minutes.";
const transfer =
  "Transfer your dens first and enter an active moderator’s username for each community.";
function error(message: string, status: number) {
  return Response.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store" } }
  );
}
function sign(
  secret: string,
  userId: string,
  sessionId: string,
  fingerprint: string,
  nonce: string
) {
  return createHmac("sha256", secret)
    .update(
      JSON.stringify(["delete-account", userId, sessionId, fingerprint, nonce])
    )
    .digest("hex");
}

export async function GET() {
  const session = await getSessionFromApi();
  if (!session) {
    return error(reauthenticate, 401);
  }
  const userId = session.user.id;
  if (session.user.role === "admin") {
    return error(
      "Transfer the administrator role before deleting your account.",
      409
    );
  }
  const ownership = await accountDeletionOwnership(userId);
  if (ownership.ownsDen) {
    return error(transfer, 409);
  }
  const secret = accountDeletionReservationKey();
  const fingerprint = await accountCredentialFingerprint(userId);
  if (!secret || !fingerprint) {
    return error("Account deletion is temporarily unavailable.", 503);
  }
  if (new Date(session.session.createdAt).getTime() < Date.now() - 300_000) {
    return error(reauthenticate, 403);
  }
  const nonce = `${Date.now() + 300_000}.${randomUUID()}`;
  const proof = `${nonce}.${sign(secret, userId, session.session.id, fingerprint, nonce)}`;
  return Response.json(
    {
      proof,
      userId,
      receipt: receiptCode(proof),
      communities: ownership.communities,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

async function reconcileDeletedAccountChats(userId: string) {
  const members = await prisma.orm.public.MessageConversationMembers.select(
    "conversationId",
    "userId"
  )
    .where((member) =>
      and(
        member.leftAt.isNull(),
        member.conversation.some((chat) =>
          chat.messageConversationMembers.some((departed) =>
            departed.userId.eq(userId)
          )
        )
      )
    )
    .all();
  const audiences = Map.groupBy(members, (member) => member.conversationId);
  await Promise.allSettled([
    unreadMessageCache.resetMany(members.map((member) => member.userId)),
    ...Array.from(audiences, ([conversationId, audience]) =>
      publishDenMembershipChanged({
        action: "left",
        actorId: userId,
        conversationId,
        memberIds: audience.map((member) => member.userId),
      })
    ),
  ]);
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (
    (origin && origin !== new URL(resolveAppOrigin()).origin) ||
    request.headers.get("sec-fetch-site") === "cross-site"
  ) {
    return error("Invalid origin.", 403);
  }
  if (
    request.headers.get("content-type")?.split(";")[0]?.trim() !==
    "application/json"
  ) {
    return error("Expected JSON.", 415);
  }
  const parsed = confirmation.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return error("Check your username and confirmation phrase.", 400);
  }
  const { proof, username } = parsed.data;
  const [expiry, random, signature] = proof.split(".");
  const expired = Number(expiry) <= Date.now();
  if (!signature || Number(expiry) + 86_400_000 <= Date.now()) {
    return error(reauthenticate, 403);
  }
  const receipt = receiptCode(proof);
  const receiptDigest = digest(receipt);
  const session = await getSessionFromApi();
  if (!session || expired) {
    const requests = prisma.orm.public.AccountDeletionRequests;
    if (
      await requests.select("receiptDigest").where({ receiptDigest }).first()
    ) {
      return privateResponse({ status: "accepted", receipt });
    }
    // Confirm a lost response issued before separate progress codes existed.
    const legacy = await requests
      .select("receiptDigest")
      .where({ receiptDigest: digest(proof) })
      .first();
    return legacy
      ? privateResponse({ status: "accepted" })
      : error(reauthenticate, expired ? 403 : 401);
  }
  const userId = session.user.id;
  const sessionId = session.session.id;
  const limit = await consumeRateLimit({
    bucket: "account-deletion",
    identifier: userId,
    failClosed: true,
    limit: 5,
    windowSeconds: 300,
  });
  if (!limit.allowed) {
    return error("Please try again in a few minutes.", 429);
  }
  const secret = accountDeletionReservationKey();
  const fingerprint = await accountCredentialFingerprint(userId);
  if (
    !secret ||
    !fingerprint ||
    !timingSafeEqual(
      Buffer.from(signature),
      Buffer.from(
        sign(secret, userId, sessionId, fingerprint, `${expiry}.${random}`)
      )
    )
  ) {
    return error(reauthenticate, 403);
  }
  const result = await requestAccountDeletion({
    userId,
    sessionId,
    username,
    successors: parsed.data.successors,
    receiptDigest,
    fingerprint,
  });
  switch (result.status) {
    case "accepted": {
      await Promise.allSettled([
        hybridSessionStore.deleteByUserId(userId),
        reconcileDeletedAccountChats(userId),
        userCache.invalidateAllUserCaches(userId),
      ]);
      const matched = await prisma.orm.public.AccountDeletionRequests.select(
        "receiptDigest"
      )
        .where({ receiptDigest })
        .first();
      return privateResponse(matched ? { ...result, receipt } : result);
    }
    case "admin-required": {
      return error(
        "Transfer the administrator role before deleting your account.",
        409
      );
    }
    case "reauthenticate": {
      return error(reauthenticate, 403);
    }
    case "confirmation-mismatch": {
      return error("Enter your current username exactly.", 400);
    }
    case "ownership-transfer-required": {
      return error(transfer, 409);
    }
    default: {
      return error("Account deletion is temporarily unavailable.", 503);
    }
  }
}
