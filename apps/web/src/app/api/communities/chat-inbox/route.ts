import { getCommunityChatInbox } from "@asm/db";

import { getSessionFromApi } from "@/lib/auth/session";
import { communityChatAvailabilityResponse } from "@/lib/communities/chat-api";
import { orderShareDestinations } from "@/lib/communities/share-order";

export async function GET(request: Request) {
  const session = await getSessionFromApi();
  if (!session?.user?.id) {
    return Response.json(
      { error: "Sign in to view your communities" },
      { status: 401 }
    );
  }
  const unavailable = communityChatAvailabilityResponse();
  if (unavailable) {
    return unavailable;
  }
  try {
    const inbox = await getCommunityChatInbox(session.user.id);
    const communities =
      new URL(request.url).searchParams.get("share") === "1"
        ? await orderShareDestinations(
            inbox,
            session.user.id,
            "community",
            (entry) => entry.community.id
          )
        : inbox;
    return Response.json(
      { communities },
      { headers: { "cache-control": "private, no-store", vary: "Cookie" } }
    );
  } catch {
    return Response.json(
      { error: "Couldn't load community chats" },
      { status: 503 }
    );
  }
}
