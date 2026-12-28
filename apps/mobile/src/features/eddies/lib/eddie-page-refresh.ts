import { isEddieProcessing } from "@asm/ui/lib/eddie-outbox";

import type { CommentsPage, FeedComment } from "@/features/feed/lib/feed-api";

function hasPendingMedia(comment: FeedComment) {
  return (
    !comment.deleted &&
    comment.attachments?.some((media) => isEddieProcessing(media.status))
  );
}

// The comments endpoint returns each root with all its descendants. Keep the
// request cursor separately from the list's "load previous" cursor so a poll
// can revisit a loaded thread without rewinding pagination.
export function createEddiePageRefresh() {
  const pages = new Map<string, string>();
  let head = new Set<string>();
  let lastCursor: string | undefined;

  function record(cursor: string | null, page: CommentsPage) {
    if (cursor) {
      for (const comment of page.comments) {
        pages.set(comment.id, cursor);
      }
      return;
    }
    const nextHead = new Set(page.comments.map((comment) => comment.id));
    // Newly posted roots can push a processing reply just outside the head.
    if (page.previousCursor) {
      for (const id of head) {
        if (!nextHead.has(id)) {
          pages.set(id, page.previousCursor);
        }
      }
    }
    head = nextHead;
  }

  function next(comments: readonly FeedComment[]) {
    const pending = new Set<string>();
    for (const comment of comments) {
      if (!hasPendingMedia(comment) || head.has(comment.id)) {
        continue;
      }
      // A live reply can arrive after its parent page was fetched.
      const root = comment.rootId ?? comment.parentId ?? comment.id;
      const cursor = pages.get(comment.id) ?? pages.get(root);
      if (cursor && !head.has(root)) {
        pending.add(cursor);
      }
    }
    const cursors = [...pending];
    const previous = lastCursor ? cursors.indexOf(lastCursor) : -1;
    lastCursor = cursors[previous + 1] ?? cursors[0];
    return lastCursor;
  }

  return { next, record };
}

// Only update pending rows. A delete or vote during a slow request wins over
// the older page response, and newly arrived replies stay in the list.
export function refreshEddieMedia(
  current: FeedComment[],
  refreshed: readonly FeedComment[]
) {
  const byId = new Map(refreshed.map((comment) => [comment.id, comment]));
  return current.map((comment) => {
    const update = byId.get(comment.id);
    if (!update || !hasPendingMedia(comment)) {
      return comment;
    }
    return update.deleted
      ? update
      : { ...comment, attachments: update.attachments };
  });
}
