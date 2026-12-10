import { getSessionFromApi } from "@/lib/auth/session";
import { recordPostViews } from "@/lib/posts/record-views";

export async function POST(
  _request: Request,
  context: { params: Promise<{ postId: string }> }
) {
  try {
    const { postId } = await context.params;
    if (!postId) {
      return Response.json({ error: "Post ID is required" }, { status: 400 });
    }

    const session = await getSessionFromApi();
    const userId = session?.user?.id;
    if (!userId) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const result = await recordPostViews([postId], userId);
    if (!result.allowed) {
      return Response.json(
        {
          error: result.unavailable
            ? "View recording is temporarily unavailable."
            : "Too many view requests. Please slow down.",
        },
        {
          headers: { "retry-after": String(result.retryAfter) },
          status: result.unavailable ? 503 : 429,
        }
      );
    }
    const counts = result.counts.get(postId);
    if (!counts) {
      return Response.json({ error: "Post not found" }, { status: 404 });
    }
    return Response.json({ success: true, viewCount: counts.viewCount });
  } catch (error) {
    console.error("Failed to increment view count:", error);
    return Response.json(
      { error: "Failed to increment view count" },
      { status: 500 }
    );
  }
}
