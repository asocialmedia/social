import { create } from "zustand";

interface Destination {
  viewerId: string;
  postId: string;
  parentId?: string | null;
}
interface PendingEddie extends Destination {
  content: string;
  preview?: string;
  mediaId?: string;
}
interface Receipt {
  id: string;
  postId?: string;
  parentId?: string | null;
  user?: { id: string } | null;
  submissionId?: string;
  attachments?: readonly { id: string }[] | null;
}
export function eddieScope({ viewerId, postId, parentId }: Destination) {
  return JSON.stringify([viewerId, postId, parentId ?? null]);
}

type Pending = Record<string, PendingEddie>;
const useQueue = create<Pending>(() => ({}));

export function useSendingEddie(scope: string) {
  return useQueue((state) => Boolean(state[scope]));
}

function matchesDraft(
  draft: Destination & { mediaId?: string },
  comment: Receipt
) {
  return (
    comment.postId === draft.postId &&
    (comment.parentId ?? null) === (draft.parentId ?? null) &&
    comment.user?.id === draft.viewerId &&
    comment.attachments?.some((media) => media.id === draft.mediaId)
  );
}

export function pendingForThread(
  queue: Pending,
  viewerId: string | undefined,
  postId: string,
  comments: readonly Receipt[]
) {
  return Object.entries(queue).filter(
    ([, draft]) =>
      draft.preview &&
      draft.viewerId === viewerId &&
      draft.postId === postId &&
      !(draft.mediaId && comments.some((row) => matchesDraft(draft, row)))
  );
}

export function usePendingEddies(
  viewerId: string | undefined,
  postId: string,
  comments: readonly Receipt[]
) {
  return pendingForThread(useQueue(), viewerId, postId, comments);
}

// Keep the sender's own preview while a finalized upload is still processing.
// It never enters the stream, persisted cache, or a different viewer's UI.
const previews = new Map<string, { viewerId: string; uri: string }>();
export function getEddiePreview(viewerId: string | undefined, mediaId: string) {
  const item = previews.get(mediaId);
  if (item && item.viewerId === viewerId) {
    return item.uri;
  }
  // The author can see the stream echo before the HTTP write resolves.
  return Object.values(useQueue.getState()).find(
    (draft) => draft.viewerId === viewerId && draft.mediaId === mediaId
  )?.preview;
}

export function isEddieProcessing(status?: string | null) {
  return (
    status === "QUARANTINED" || status === "SCANNING" || status === "PROCESSING"
  );
}

// Claim synchronously, before a second keypress or another mounted composer
// can enqueue the same draft. Keep previews out of account and network caches.
export async function sendEddieOnce<T>(
  draft: PendingEddie,
  prepare: () => Promise<string | undefined>,
  publish: (mediaIds: string[]) => Promise<T>
): Promise<T | null> {
  const scope = eddieScope(draft);
  if (!draft.viewerId || useQueue.getState()[scope]) {
    return null;
  }
  useQueue.setState({ [scope]: draft });
  try {
    const mediaId = await prepare();
    if (draft.preview && !mediaId) {
      throw new Error("Eddie attachment unavailable");
    }
    if (mediaId) {
      useQueue.setState({ [scope]: { ...draft, mediaId } });
    }
    if (!mediaId || !draft.preview) {
      return await publish(mediaId ? [mediaId] : []);
    }
    const preview = { viewerId: draft.viewerId, uri: draft.preview };
    const result = await publish([mediaId]);
    previews.set(mediaId, preview);
    setTimeout(() => {
      if (previews.get(mediaId) === preview) {
        previews.delete(mediaId);
        if (preview.uri.startsWith("blob:")) {
          URL.revokeObjectURL(preview.uri);
        }
      }
    }, 90_000);
    return result;
  } finally {
    const { [scope]: _sent, ...remaining } = useQueue.getState();
    useQueue.setState(remaining, true);
  }
}

// A local receipt and multiple stream subscribers can all report the same
// commit. Remember only recent ids and count each change in either order.
const counted = new Set<string>();
export function firstEddieChange(id: string, delta: 1 | -1) {
  const key = `${String(delta)}:${id}`;
  if (counted.has(key)) {
    return false;
  }
  counted.add(key);
  if (counted.size > 2048) {
    const first = counted.values().next().value;
    if (first) {
      counted.delete(first);
    }
  }
  return true;
}

// Upload deduplication can hand two replies the same media ID. Only the
// author's echo of this specific attempt can recover a lost HTTP response.
export function createEddieReceipts<T extends Receipt>(
  nextId: () => string = () => crypto.randomUUID()
) {
  type Attempt = Destination & { mediaId?: string };
  const inFlight = new Map<string, { draft: Attempt; comment?: T }>();
  return {
    observe(comment: T) {
      const slot = comment.submissionId && inFlight.get(comment.submissionId);
      if (slot && matchesDraft(slot.draft, comment)) {
        slot.comment = comment;
      }
    },
    async publish(
      draft: Attempt,
      write: (submissionId?: string) => Promise<T>
    ) {
      if (!draft.mediaId) {
        return await write();
      }
      const submissionId = nextId();
      const slot: { draft: Attempt; comment?: T } = { draft };
      inFlight.set(submissionId, slot);
      try {
        return await write(submissionId);
      } catch (error) {
        if (slot.comment) {
          return slot.comment;
        }
        throw error;
      } finally {
        inFlight.delete(submissionId);
      }
    },
  };
}
