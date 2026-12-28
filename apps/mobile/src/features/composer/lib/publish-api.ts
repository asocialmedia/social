// Publishing for the native composers: posts and responses through the REST
// POST /api/posts (which runs web's submitPost), eddies through
// POST /api/posts/:id/comments, eddie deletion through
// DELETE /api/comments/:id.
//
// Posts carry an Idempotency-Key per composed post, so retries after a
// dropped connection can never publish twice: a retry of a create that
// already landed answers 409 duplicate and resolves to that post. Eddie
// creation has no server-side key, so it only auto-retries a 429 (rejected
// before anything was written); any other failure keeps the draft for a
// manual resend instead of risking a double eddie.
import type { BlueskyDelivery } from "@asm/protocols/contracts";
import { randomUUID } from "expo-crypto";

import type { FeedComment } from "@/features/feed/lib/feed-api";
import type { FeedPost } from "@/features/feed/lib/feed-types";
import { HttpError, sleep, withRetry } from "@/features/media-upload/lib/retry";
import { apiJson } from "@/features/media-upload/lib/upload-api";
import { logError, logInfo, logWarn } from "@/lib/lifecycle/telemetry";

import { runPublishFlow } from "./publish-flow";

export interface CreatePostPayload {
  blueskyDid?: string;
  communityId?: string;
  communitySharePostId?: string;
  hnStory?: {
    by?: string | null;
    descendants?: number | null;
    score?: number | null;
    storyId: number;
    time?: number | null;
    title: string;
    url?: string | null;
  };
  worldStory?: {
    author?: string | null;
    comments?: number | null;
    discussion?: string | null;
    image?: string | null;
    key?: string | null;
    points?: number | null;
    published?: number | null;
    source: string;
    summary?: string | null;
    title: string;
    url: string;
  };
  content: string;
  dismissedEmbedUrls?: string[];
  isGust?: boolean;
  mediaIds: string[];
  mentions: string[];
  parentPostId?: string;
  externalParentUri?: string;
  tags: string[];
}

type PublishedPost = FeedPost & { blueskyDelivery?: BlueskyDelivery };

export type PublishResult =
  | { kind: "created"; post: PublishedPost }
  | { kind: "duplicate"; postId: string };

export function newIdempotencyKey(): string {
  return randomUUID();
}

export async function publishPost(
  payload: CreatePostPayload,
  idempotencyKey: string,
  signal?: AbortSignal
): Promise<PublishResult> {
  const startedAt = Date.now();
  try {
    const outcome = await runPublishFlow(
      () =>
        apiJson<PublishedPost>("/api/posts", {
          body: payload,
          headers: { "idempotency-key": idempotencyKey },
          method: "POST",
          signal,
        }),
      {
        onRetry: (error, attempt, delayMs) =>
          logWarn("publish.retry", {
            attempt,
            delayMs,
            status: error instanceof HttpError ? error.status : 0,
          }),
        signal,
        wait: sleep,
      }
    );
    if (outcome.kind === "duplicate") {
      logInfo("publish.deduplicated", {});
    } else {
      logInfo("publish.done", {
        attachments: payload.mediaIds.length,
        ms: Date.now() - startedAt,
        response: Boolean(payload.parentPostId),
      });
    }
    return outcome;
  } catch (error) {
    logError("publish.failed", error, {
      status: error instanceof HttpError ? error.status : 0,
    });
    throw error;
  }
}

export async function createEddie(
  postId: string,
  input: {
    content: string;
    expectedViewerId: string;
    mediaIds?: string[];
    parentId?: string;
    submissionId?: string;
  },
  signal?: AbortSignal
): Promise<FeedComment> {
  const isExternal = postId.startsWith("at://") || postId.startsWith("at%3A");
  if (isExternal) {
    const rawUri = postId.startsWith("at%3A")
      ? decodeURIComponent(postId)
      : postId;
    const { mutateExternal } =
      await import("@/features/feed/lib/external-interactions");
    if (signal?.aborted) {
      throw new Error("Account changed");
    }
    await mutateExternal({
      action: "comment",
      expectedViewerId: input.expectedViewerId,
      content: input.content,
      requestId: crypto.randomUUID(),
      uri: rawUri,
    });
    const { authClient } = await import("@/features/auth/lib/auth-client");
    const session = await authClient.getSession();
    logInfo("eddie.created", {
      attachments: input.mediaIds?.length ?? 0,
      external: true,
      reply: Boolean(input.parentId),
    });
    return {
      content: input.content,
      createdAt: new Date().toISOString(),
      deleted: false,
      id: `local-${Date.now()}`,
      parentId: input.parentId ?? null,
      postId: rawUri,
      user: {
        avatarUrl: session?.user?.avatarUrl ?? null,
        displayName:
          session?.user?.displayName || session?.user?.username || "You",
        id: input.expectedViewerId,
        username: session?.user?.username || "you",
      },
    };
  }

  const path = `/api/posts/${encodeURIComponent(postId)}/comments`;
  for (let attempt = 1; ; attempt += 1) {
    if (signal?.aborted) {
      throw new Error("Account changed");
    }
    try {
      // eslint-disable-next-line no-await-in-loop -- only a rate-limited attempt is retried, one at a time
      const comment = await apiJson<FeedComment>(path, {
        body: {
          content: input.content,
          expectedViewerId: input.expectedViewerId,
          submissionId: input.submissionId,
          ...(input.mediaIds && input.mediaIds.length > 0
            ? { mediaIds: input.mediaIds }
            : {}),
          ...(input.parentId ? { parentId: input.parentId } : {}),
        },
        // Let an already dispatched request finish. Aborting after commit
        // would keep a sent draft around for an unintended retry.
        dispatchSignal: signal,
        method: "POST",
      });
      logInfo("eddie.created", {
        attachments: input.mediaIds?.length ?? 0,
        reply: Boolean(input.parentId),
      });
      return comment;
    } catch (error) {
      if (error instanceof HttpError && error.status === 429 && attempt < 3) {
        // eslint-disable-next-line no-await-in-loop -- honor the server's retry-after before the next attempt
        await sleep(error.retryAfterMs ?? 2000 * attempt, signal);
        continue;
      }
      logError("eddie.create_failed", error, {
        status: error instanceof HttpError ? error.status : 0,
      });
      throw error;
    }
  }
}

// Deleting is idempotent server-side (an already-deleted eddie answers
// success), so it retries freely.
export async function deleteEddie(
  commentId: string,
  uri?: string
): Promise<void> {
  if (uri && (uri.startsWith("at://") || uri.startsWith("at%3A"))) {
    const rawUri = uri.startsWith("at%3A") ? decodeURIComponent(uri) : uri;
    const { mutateExternal } =
      await import("@/features/feed/lib/external-interactions");
    await mutateExternal({
      action: "delete_comment",
      commentId,
      uri: rawUri,
    });
    logInfo("eddie.deleted", { external: true });
    return;
  }
  await withRetry(
    () =>
      apiJson(`/api/comments/${encodeURIComponent(commentId)}`, {
        method: "DELETE",
      }),
    { attempts: 3 }
  );
  logInfo("eddie.deleted", {});
}
