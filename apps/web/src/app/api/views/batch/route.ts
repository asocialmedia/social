import { createLogger } from "@asm/logger";
import { readJsonBounded } from "@asm/protocols/discovery";

import { getSessionFromApi } from "@/lib/auth/session";
import { recordPostViews } from "@/lib/posts/record-views";

const logger = createLogger({ serviceName: "post-views" });

// View milestones pay aura, so only signed-in readers can add to the counter.
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await readJsonBounded(
      request,
      64 * 1024,
      AbortSignal.any([request.signal, AbortSignal.timeout(5000)])
    );
  } catch (error) {
    if (
      request.signal.aborted ||
      (error instanceof Error &&
        (error.name === "AbortError" ||
          ("code" in error && error.code === "ECONNRESET")))
    ) {
      return new Response(null, { status: 499 });
    }
    if (error instanceof Error && error.name === "TimeoutError") {
      return Response.json({ error: "View batch timed out" }, { status: 408 });
    }
    return Response.json({ error: "Invalid view batch" }, { status: 400 });
  }
  if (typeof body !== "object" || body === null || !("postIds" in body)) {
    return Response.json({ error: "Invalid view batch" }, { status: 400 });
  }
  const postIds = Array.isArray(body.postIds)
    ? [
        ...new Set(
          body.postIds
            .filter((id): id is string => typeof id === "string")
            .slice(0, 100)
        ),
      ]
    : [];
  try {
    const session = await getSessionFromApi();
    const userId = session?.user?.id;
    if (
      !userId &&
      "viewerId" in body &&
      typeof body.viewerId === "string" &&
      postIds.length
    ) {
      logger.warn(
        {
          event: "post.views.deferred",
          reason: "session_missing",
          batchSize: postIds.length,
        },
        "Post view session unavailable"
      );
      return Response.json({ error: "Sign in required" }, { status: 401 });
    }
    // A queued observation may outlive its session during account switching.
    if (
      !userId ||
      postIds.length === 0 ||
      ("viewerId" in body && body.viewerId !== userId)
    ) {
      return Response.json({ results: {}, success: true });
    }

    const client =
      "client" in body && (body.client === "web" || body.client === "native")
        ? body.client
        : "legacy";
    const result = await recordPostViews(postIds, userId, client);
    if (!result.allowed) {
      return Response.json(
        {
          error: result.unavailable
            ? "View recording is temporarily unavailable."
            : "Too many view requests. Please slow down.",
        },
        {
          headers: {
            "retry-after": String(result.retryAfter),
          },
          status: result.unavailable ? 503 : 429,
        }
      );
    }

    const results = Object.fromEntries(
      Array.from(result.counts, ([postId, count]) => [postId, count.viewCount])
    );
    return Response.json({
      results,
      success: true,
      ...(client === "legacy"
        ? {}
        : { unavailableIds: postIds.filter((id) => !result.counts.has(id)) }),
    });
  } catch {
    logger.error(
      { event: "post.views.failed", batchSize: postIds.length },
      "Post view batch failed"
    );
    return Response.json(
      { error: "Failed to increment views" },
      { status: 500 }
    );
  }
}
