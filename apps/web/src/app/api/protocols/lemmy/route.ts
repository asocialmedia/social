import { lemmyTopComments } from "@asm/protocols/contracts";
import type {
  LemmyCommentPreview,
  LemmyDirectory,
  LemmyDiscussion,
  LemmyFeed,
} from "@asm/protocols/contracts";
import { z } from "zod";

import { protocolRoute } from "@/lib/protocols/gateway";
import { viewerLemmySource } from "@/lib/protocols/lemmy-viewer";

const ref = z
  .string()
  .min(1)
  .max(2048)
  .regex(/^[\w-]+$/u);
const query = z.union([
  z.strictObject({ post: ref }),
  z.strictObject({ preview: ref }),
  z.strictObject({
    community: ref,
    sort: z.enum(["active", "hot", "new", "top"]).default("active"),
    cursor: ref.optional(),
  }),
  z.strictObject({}).transform(() => ({ directory: true })),
]);
const missing = () =>
  Response.json({ error: "Content unavailable" }, { status: 404 });

export function GET(request: Request) {
  return protocolRoute(request, "lemmy", async () => {
    const params = new URL(request.url).searchParams;
    const input = query.safeParse(Object.fromEntries(params));
    if (!input.success || params.size !== new Set(params.keys()).size) {
      return Response.json({ error: "Invalid request" }, { status: 400 });
    }
    const source = await viewerLemmySource();
    const context = {
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]),
    };
    if ("post" in input.data || "preview" in input.data) {
      const thread = await source.thread(
        "post" in input.data ? input.data.post : input.data.preview,
        context
      );
      const root = thread.post && source.card(thread.post);
      if (root?.kind !== "post") {
        return missing();
      }
      const comments = thread.replies.map((item) => item.comment);
      if ("preview" in input.data) {
        return Response.json({
          postId: root.post.id,
          nsfw: root.post.nsfw || root.community.nsfw,
          comments: lemmyTopComments(comments),
        } satisfies LemmyCommentPreview);
      }
      return Response.json({
        community: root.community,
        post: root.post,
        comments,
        partial: Boolean(thread.partial),
      } satisfies LemmyDiscussion);
    }
    const page = await source.discover(
      "community" in input.data ? input.data : undefined,
      context
    );
    if ("partial" in page) {
      return Response.json({
        communities: page.items
          .map((item) => source.card(item))
          .flatMap((item) =>
            item.kind === "community" ? [item.community] : []
          ),
        partial: page.partial,
      } satisfies LemmyDirectory);
    }
    if (!page.community) {
      return missing();
    }
    const header = source.card({
      kind: "community",
      community: page.community,
    });
    if (header.kind !== "community") {
      return missing();
    }
    return Response.json({
      community: header.community,
      posts: page.items
        .map((item) => source.card(item))
        .flatMap((item) => (item.kind === "post" ? [item.post] : [])),
      nextCursor: page.cursor,
    } satisfies LemmyFeed);
  });
}
