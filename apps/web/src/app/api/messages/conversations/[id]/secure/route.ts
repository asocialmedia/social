import { relayCredential } from "@asm/config/relay-credential";
import {
  ChatLifecycleError,
  CommunityChatError,
  communityDeliveryAccess,
  hasSafetyRestriction,
  privateDeliveryConsent,
  publishChatLifecycleChange,
} from "@asm/db";
import { z } from "zod";

import { getSessionCheckFromApi } from "@/lib/auth/session";
import { communityChatAvailabilityResponse } from "@/lib/communities/chat-api";
import { consumeDenRateLimit } from "@/lib/messages/den-rate-limit";
import { verifyCommand } from "@/lib/messages/secure/device-proof";
import { directory, verifyDirectory } from "@/lib/messages/secure/directory";
import {
  chunkData,
  chunkIndex,
  encryptedSizes,
  filePart,
} from "@/lib/messages/secure/file-transfer";
import { matchesDeliveryOrigin } from "@/lib/messages/secure/origin";
import {
  configuredPilot,
  isCommunityThread,
  matchesPilotOrigin,
} from "@/lib/messages/secure/pilot";
import {
  groupRoom,
  matchesRoster,
  matchesPackets,
  roster,
} from "@/lib/messages/secure/roster";
import { directoryHeader } from "@/lib/messages/secure/witness";
import {
  getConversationForUser,
  hasLeftConversation,
  parseBoundedJsonBody,
} from "@/lib/messages/server";

const identifier = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9_-]+$/u);
const cursor = z.number().int().nonnegative();
const packet = z.strictObject({
  recipient: identifier,
  device: identifier,
  ciphertext: z
    .string()
    .min(32)
    .max(262_144)
    .regex(/^[a-f0-9]+$/u),
});
const schema = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("deliveryConsent"),
    action: z.enum(["approve", "withdraw", "status"]),
    version: z.union([z.literal(1), z.literal(2)]),
    membershipSeq: cursor,
  }),
  z.strictObject({
    op: z.literal("upload"),
    chunk: z.strictObject({
      id: identifier,
      part: filePart,
      index: chunkIndex,
      data: chunkData,
    }),
  }),
  z.strictObject({
    op: z.literal("download"),
    seq: cursor.positive(),
    part: filePart,
    index: chunkIndex,
  }),
  z.strictObject({
    op: z.literal("approve"),
    device: identifier,
    key: z.string().regex(/^[a-zA-Z0-9_-]{43}$/u),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
  }),
  z.strictObject({
    op: z.literal("enroll"),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
  }),
  z.strictObject({ op: z.literal("devices"), owner: identifier }),
  z.strictObject({ op: z.literal("revoke"), device: identifier }),
  z.strictObject({
    op: z.literal("clearDelivered"),
    through: cursor.positive(),
    id: identifier,
  }),
  z.strictObject({ op: z.literal("read"), device: identifier, after: cursor }),
  z.strictObject({
    op: z.literal("append"),
    id: identifier,
    expected: cursor,
    files: encryptedSizes.optional(),
    packets: z.array(packet).min(1).max(256),
  }),
  z.strictObject({
    op: z.literal("claim"),
    owner: identifier,
    device: identifier,
    id: identifier,
  }),
  z.strictObject({
    op: z.literal("publish"),
    device: identifier,
    prekey: z
      .string()
      .min(32)
      .max(16_384)
      .regex(/^[a-f0-9]+$/u),
  }),
]);

function empty(status: number) {
  return new Response(null, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

async function threadAccess(room: string, actor: string) {
  if (
    process.env.ASM_COMMUNITY_DELIVERY !== "private-threads" ||
    communityChatAvailabilityResponse(false)
  ) {
    return null;
  }
  try {
    return await communityDeliveryAccess(room, actor);
  } catch (error) {
    if (error instanceof CommunityChatError) {
      return null;
    }
    throw error;
  }
}

export async function GET(
  _request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const { id } = await ctx.params;
  if (
    !isCommunityThread(id) ||
    !process.env.ASM_RELAY_PORT ||
    (process.env.NODE_ENV === "production" && !(await configuredPilot(id)))
  ) {
    return empty(404);
  }
  const session = await getSessionCheckFromApi();
  if ("status" in session) {
    return empty(session.status);
  }
  const actor = session.result?.user?.id;
  if (!actor) {
    return empty(401);
  }
  const limited = await consumeDenRateLimit(
    {
      bucket: "secure-delivery",
      window: "sliding",
      limit: 120,
      windowSeconds: 60,
    },
    actor
  );
  if (limited) {
    return limited;
  }
  const access = await threadAccess(id, actor);
  return access
    ? Response.json(access.roster, {
        headers: { "cache-control": "private, no-store" },
      })
    : empty(404);
}

async function deliveryRoom(room: string, actor: string) {
  if (isCommunityThread(room)) {
    const access = await threadAccess(room, actor);
    if (!access) {
      return null;
    }
    return {
      type: "DEN" as const,
      ownerId: access.roster.owner,
      membershipSeq: access.roster.version,
      memberIds: access.roster.members,
      thread: access,
    };
  }
  const conversation = await getConversationForUser(room, actor);
  if (!conversation || hasLeftConversation(conversation, actor)) {
    return null;
  }
  return {
    type: conversation.type,
    ownerId: conversation.ownerId,
    membershipSeq: conversation.membershipSeq,
    memberIds: conversation.members
      .filter((m) => !m.leftAt)
      .map((m) => m.userId),
    thread: null,
  };
}

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const { id: room } = await ctx.params;
  const pilot =
    process.env.NODE_ENV === "production" ? await configuredPilot(room) : null;
  const inline = process.env.ASM_RELAY_TOKEN;
  const file = process.env.ASM_RELAY_TOKEN_FILE;
  const port = Number(process.env.ASM_RELAY_PORT);
  if (
    (process.env.NODE_ENV === "production" && !pilot) ||
    (!inline && !file) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65_535
  ) {
    return empty(404);
  }
  if (
    !(pilot
      ? matchesPilotOrigin(request, pilot)
      : matchesDeliveryOrigin(request)) ||
    request.headers.get("content-type")?.split(";")[0] !== "application/json"
  ) {
    return empty(403);
  }
  const session = await getSessionCheckFromApi();
  if ("status" in session) {
    const response = empty(session.status);
    if (session.status === 429 && session.retryAfter) {
      response.headers.set("retry-after", session.retryAfter);
    }
    return response;
  }
  const actor = session.result?.user?.id;
  if (!actor) {
    return empty(401);
  }
  const limited = await consumeDenRateLimit(
    {
      bucket: "secure-delivery",
      window: "sliding",
      limit: 120,
      windowSeconds: 60,
    },
    actor
  );
  if (limited) {
    return limited;
  }

  const conversation = await deliveryRoom(room, actor);
  if (!conversation) {
    return empty(404);
  }
  let body: unknown;
  try {
    body = await parseBoundedJsonBody(request, 1_000_000);
  } catch (error) {
    return empty(
      error instanceof Error && error.message === "BODY_TOO_LARGE" ? 413 : 400
    );
  }
  const verified = await verifyCommand(body, actor, room);
  if (!verified || typeof body !== "string") {
    return empty(403);
  }
  const parsed = schema.safeParse(verified.command);
  if (!parsed.success) {
    return empty(400);
  }
  const command = parsed.data;
  const writing = command.op === "append" || command.op === "upload";
  if (writing && (await hasSafetyRestriction(actor, ["restrictMessaging"]))) {
    return empty(403);
  }
  const members = new Set(conversation.memberIds);
  if (conversation.thread) {
    if (command.op === "deliveryConsent") {
      return empty(403);
    }
    if (
      writing &&
      (!conversation.thread.canSend || communityChatAvailabilityResponse(true))
    ) {
      return empty(403);
    }
  }
  if (
    (command.op === "append" &&
      command.packets.some((item) => !members.has(item.recipient))) ||
    ((command.op === "claim" || command.op === "devices") &&
      !members.has(command.owner))
  ) {
    return empty(404);
  }
  let target = room;
  const scoped = [
    "deliveryConsent",
    "read",
    "append",
    "upload",
    "download",
    "clearDelivered",
  ].includes(command.op);
  if (conversation.type === "DEN" && scoped) {
    const result = roster.safeParse(verified.group);
    if (!result.success || !conversation.ownerId) {
      return empty(403);
    }
    const { data: group } = result;
    if (
      !matchesRoster(group, {
        owner: conversation.ownerId,
        members: [...members],
        version: conversation.membershipSeq,
      }) ||
      !group.members.some(
        (member) =>
          member.user === actor && member.device === verified.proof.device
      ) ||
      (command.op === "append" &&
        !matchesPackets(group, actor, verified.proof.device, command.packets))
    ) {
      return empty(403);
    }
    target = await groupRoom(
      conversation.thread ? `${room}_${conversation.thread.generation}` : room,
      group
    );
  } else if (
    verified.group !== undefined ||
    (conversation.type === "DEN" && ["publish", "claim"].includes(command.op))
  ) {
    return empty(403);
  }
  const token = await relayCredential(inline, file);
  if (!token) {
    return empty(503);
  }
  try {
    const response = await fetch(`http://127.0.0.1:${port}/v1`, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        actor,
        room: target,
        // A self lookup authenticates the enrolled device and consumes the signed nonce.
        command:
          command.op === "deliveryConsent"
            ? { op: "devices", owner: actor }
            : command,
        proof: verified.proof,
      }),
    });
    if (!response.ok) {
      return empty(
        [400, 403, 404, 409, 412, 413, 429].includes(response.status)
          ? response.status
          : 503
      );
    }
    if (command.op === "deliveryConsent") {
      if (pilot && command.action === "approve") {
        const listing = directory.parse(await response.json());
        const evidence = await directoryHeader(
          actor,
          verified.proof.nonce,
          token
        );
        if (
          !evidence ||
          !listing.devices.some(
            (entry) =>
              entry.device === verified.proof.device &&
              entry.key === verified.proof.key
          )
        ) {
          return empty(503);
        }
        await verifyDirectory(
          process.env.NEXT_PUBLIC_ASM_DIRECTORY_KEY,
          evidence,
          body,
          actor,
          listing.devices
        );
      } else {
        await response.body?.cancel();
      }
      try {
        const result = await privateDeliveryConsent({
          conversationId: room,
          userId: actor,
          action: command.action,
          version: command.version,
          membershipSeq: command.membershipSeq,
          groupRoom: conversation.type === "DEN" ? target : undefined,
        });
        if (result.version && result.required > 0) {
          await publishChatLifecycleChange(room);
        }
        return Response.json(result, {
          headers: { "cache-control": "no-store" },
        });
      } catch (error) {
        if (error instanceof ChatLifecycleError) {
          return Response.json(
            { code: error.code },
            { status: error.status, headers: { "cache-control": "no-store" } }
          );
        }
        throw error;
      }
    }
    const headers = new Headers({ "cache-control": "no-store" });
    if (command.op === "devices") {
      const proof = await directoryHeader(
        command.owner,
        verified.proof.nonce,
        token
      );
      if (proof) {
        headers.set("x-asm-directory", proof);
      }
    }
    return Response.json(await response.json(), { headers });
  } catch {
    return empty(503);
  }
}
