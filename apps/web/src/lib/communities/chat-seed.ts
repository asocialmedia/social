import { getCommunityChatMessages } from "@asm/db";
import type {
  CommunityChatMessagePage,
  CommunityChatPermissions,
  CommunityChatRoom,
} from "@asm/messages";

export interface CommunityChatSeed {
  anchor: string | null;
  userId: string;
  page: CommunityChatMessagePage & {
    permissions: CommunityChatPermissions;
    room: CommunityChatRoom;
  };
}

export async function readCommunityChatSeed(
  access: {
    permissions: CommunityChatPermissions;
    requiresLease: boolean;
    room: CommunityChatRoom;
  },
  userId: string,
  anchor: string | null
): Promise<CommunityChatSeed | undefined> {
  if (
    access.requiresLease ||
    process.env.COMMUNITY_SERVER_PREFETCH === "false"
  ) {
    return undefined;
  }
  try {
    const page = await getCommunityChatMessages({
      aroundMessageId: anchor ?? undefined,
      limit: 50,
      roomId: access.room.id,
      userId,
    });
    return {
      anchor,
      userId,
      page: { ...page, permissions: access.permissions, room: access.room },
    };
  } catch {
    // The API supplies a recoverable error when the client retries.
    return undefined;
  }
}
