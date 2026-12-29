export const REPLY_OPTIONS = [
  { value: "everyone", label: "Everyone" },
  { value: "followers", label: "My followers" },
  { value: "closed", label: "No one" },
] as const;
export type ReplyPolicy = (typeof REPLY_OPTIONS)[number]["value"];
export const MAX_POST_EDITS = 5;
export const POST_EDIT_HOURS = 24;
export const POST_TEXT_LIMIT = 5000;

export function editUnavailable(
  post: { createdAt: Date | string; editCount?: number; moderated?: boolean },
  now = Date.now()
) {
  if (post.moderated) {
    return "Moderated posts cannot be edited.";
  }
  if ((post.editCount ?? 0) >= MAX_POST_EDITS) {
    return "You’ve used all five edits.";
  }
  if (
    !(new Date(post.createdAt).getTime() + POST_EDIT_HOURS * 3_600_000 > now)
  ) {
    return "The 24-hour editing window has closed.";
  }
  return null;
}

export function replyRestriction(
  post: {
    replyPolicy?: string;
    threadReplyRestriction?: string | null;
    userId: string;
    user?: { followers?: { followerId: string }[] };
  },
  viewerId?: string | null
) {
  if (post.replyPolicy === "closed") {
    return "Replies and Eddies are off.";
  }
  if (
    post.replyPolicy === "followers" &&
    post.userId !== viewerId &&
    !post.user?.followers?.some((row) => row.followerId === viewerId)
  ) {
    return "Only followers of the author can reply or leave an Eddie.";
  }
  return post.threadReplyRestriction ?? null;
}
