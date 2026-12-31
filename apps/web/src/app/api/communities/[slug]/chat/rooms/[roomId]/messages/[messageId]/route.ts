import {
  canViewCommunity,
  getCommunityBySlug,
  getCommunityChatMessage,
  getCommunityChatRoomAccess,
} from "@asm/db";

import { readOptionalViewer } from "@/lib/auth/read-viewer";
import {
  communityChatAvailabilityResponse,
  communityChatErrorResponse,
} from "@/lib/communities/chat-api";

interface RouteContext {
  params: Promise<{ messageId: string; roomId: string; slug: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  const unavailable = communityChatAvailabilityResponse(false);
  if (unavailable) {
    return unavailable;
  }
  const { messageId, roomId, slug } = await context.params;
  const viewer = await readOptionalViewer();
  if (viewer instanceof Response) {
    return viewer;
  }
  const userId = viewer?.id ?? "";
  const community = await getCommunityBySlug(slug);
  if (!community || !(await canViewCommunity(community, userId))) {
    return Response.json({ error: "Community not found" }, { status: 404 });
  }
  try {
    const access = await getCommunityChatRoomAccess(roomId, userId);
    if (access.communityId !== community.id) {
      return Response.json({ error: "Chat room not found" }, { status: 404 });
    }
    const message = await getCommunityChatMessage({
      messageId,
      roomId,
      userId,
    });
    return Response.json(
      { message },
      {
        headers: { "cache-control": "private, no-store", vary: "Cookie" },
      }
    );
  } catch (error) {
    return communityChatErrorResponse(error);
  }
}
