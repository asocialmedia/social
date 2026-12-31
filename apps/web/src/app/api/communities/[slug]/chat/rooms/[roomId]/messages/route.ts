import {
  consumeRateLimit,
  getCommunityBySlug,
  getCommunityChatRoomHistory,
  getCommunityChatRoomAccess,
  sendCommunityChatMessage,
} from "@asm/db";

import { readOptionalViewer } from "@/lib/auth/read-viewer";
import {
  communityChatAvailabilityResponse,
  communityChatErrorResponse,
} from "@/lib/communities/chat-api";
import { prepareCommunitySticker } from "@/lib/media/community-sticker-delivery";

interface RouteContext {
  params: Promise<{ roomId: string; slug: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  const unavailable = communityChatAvailabilityResponse(false);
  if (unavailable) {
    return unavailable;
  }
  const requestStarted = performance.now();
  const { roomId, slug } = await context.params;
  const viewer = await readOptionalViewer();
  if (viewer instanceof Response) {
    return viewer;
  }
  const authenticated = performance.now();
  const userId = viewer?.id ?? "";
  const community = await getCommunityBySlug(slug);
  if (!community) {
    return Response.json({ error: "Community not found" }, { status: 404 });
  }
  const url = new URL(request.url);
  try {
    const querying = performance.now();
    const page = await getCommunityChatRoomHistory({
      communityId: community.id,
      afterSequence: url.searchParams.get("after") ?? undefined,
      aroundMessageId: url.searchParams.get("around") ?? undefined,
      beforeSequence: url.searchParams.get("before") ?? undefined,
      limit: Number(url.searchParams.get("limit")) || undefined,
      roomId,
      userId,
    });
    return Response.json(page, {
      headers: {
        "cache-control": "private, no-store",
        "server-timing": `auth;dur=${(authenticated - requestStarted).toFixed(1)}, community;dur=${(querying - authenticated).toFixed(1)}, history;dur=${(performance.now() - querying).toFixed(1)}`,
        vary: "Cookie",
      },
    });
  } catch (error) {
    return communityChatErrorResponse(error);
  }
}

export async function POST(request: Request, context: RouteContext) {
  const unavailable = communityChatAvailabilityResponse(true);
  if (unavailable) {
    return unavailable;
  }
  const { roomId, slug } = await context.params;
  const viewer = await readOptionalViewer();
  if (viewer instanceof Response) {
    return viewer;
  }
  const userId = viewer?.id;
  if (!userId) {
    return Response.json(
      { error: "Sign in to send a message" },
      { status: 401 }
    );
  }
  const community = await getCommunityBySlug(slug);
  if (!community) {
    return Response.json({ error: "Community not found" }, { status: 404 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (typeof body !== "object" || body === null) {
    return Response.json({ error: "Invalid message" }, { status: 400 });
  }
  const messageInput = body as {
    stickerId?: unknown;
    clientId?: unknown;
    content?: unknown;
    replyToId?: unknown;
  };
  if (
    typeof messageInput.clientId !== "string" ||
    (typeof messageInput.content !== "string" &&
      typeof messageInput.stickerId !== "string") ||
    (messageInput.replyToId !== undefined &&
      typeof messageInput.replyToId !== "string")
  ) {
    return Response.json({ error: "Invalid message" }, { status: 400 });
  }
  try {
    const access = await getCommunityChatRoomAccess(roomId, userId);
    if (access.communityId !== community.id) {
      return Response.json({ error: "Chat room not found" }, { status: 404 });
    }
    if (!access.permissions.canSend) {
      return Response.json(
        { error: "You cannot send to this chat" },
        { status: 403 }
      );
    }
    let stickerMediaId: string | undefined;
    if (typeof messageInput.stickerId === "string") {
      if (!/^[0-9a-f-]{36}$/iu.test(messageInput.clientId)) {
        return Response.json(
          { error: "Invalid sticker operation" },
          { status: 400 }
        );
      }
      const rate = await consumeRateLimit({
        bucket: "community-sticker-send",
        identifier: userId,
        limit: 30,
        windowSeconds: 60,
      });
      if (!rate.allowed) {
        return Response.json(
          { error: "Please wait before sending another sticker" },
          { status: 429 }
        );
      }
      stickerMediaId = await prepareCommunitySticker({
        operationId: messageInput.clientId,
        roomId,
        stickerId: messageInput.stickerId,
        userId,
      });
    }
    const result = await sendCommunityChatMessage({
      clientId: messageInput.clientId,
      content: messageInput.content,
      replyToId: messageInput.replyToId,
      roomId,
      stickerMediaId,
      userId,
    });
    return Response.json(result, { status: result.replayed ? 200 : 201 });
  } catch (error) {
    return communityChatErrorResponse(error);
  }
}
