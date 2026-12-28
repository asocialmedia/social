import { findVisibleCommentPost } from "@asm/db";

import { decideMediaAccess } from "./media-access";
import type {
  MediaAccessOptions,
  MediaOwnership,
  MediaViewer,
} from "./media-access";

// Check the current comment author, even when the uploader or post owner is
// different. A block, deletion or membership change can revoke a known URL.
export async function authorizeMediaAccess(
  media: MediaOwnership,
  viewer: MediaViewer | null,
  options: Omit<MediaAccessOptions, "canReadComment">
) {
  const canReadComment = Boolean(
    media.commentId &&
    viewer &&
    (await findVisibleCommentPost(media.commentId, viewer.id))
  );
  return decideMediaAccess(media, viewer, { ...options, canReadComment });
}
