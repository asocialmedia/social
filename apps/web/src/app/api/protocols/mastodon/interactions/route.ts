import {
  externalBlockIds,
  filterExternalMediaSafety,
  externalTargetHidden,
  externalComments,
  externalPostStates,
  hiddenExternalTargets,
} from "@asm/db";
import { mastodonPostId, mastodonActorForPost } from "@asm/protocols/discovery";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import {
  mapExternalReplies,
  mapLocalComments,
} from "@/lib/protocols/external-comments";
import { externalInteraction } from "@/lib/protocols/external-interaction";
import {
  protocolRoute,
  ProtocolGatewayError,
  consumeProtocolBudget,
} from "@/lib/protocols/gateway";
import { readMastodonResource } from "@/lib/protocols/mastodon-service";

const unavailable = () =>
  Response.json({
    post: null,
    comments: { items: [], cursor: null },
  });

export function POST(request: Request) {
  return externalInteraction(request, "mastodon");
}
export function GET(request: Request) {
  return protocolRoute(request, "discovery", async () => {
    const params = new URL(request.url).searchParams;
    const uri = mastodonPostId.safeParse(params.get("uri")).data;
    const kind = params.get("kind");
    if (!uri || ![null, "post", "comments"].includes(kind)) {
      throw new ProtocolGatewayError(400, "invalid_query");
    }
    let cursor;
    const raw = params.get("cursor");
    if (raw) {
      try {
        cursor = z
          .object({ id: z.uuid(), createdAt: z.iso.datetime() })
          .parse(JSON.parse(raw.slice(0, 513)));
      } catch {
        throw new ProtocolGatewayError(400, "invalid_cursor");
      }
    }
    const session = await getSessionFromApi();
    const viewer = session?.user.id ?? "";
    if (viewer) {
      await consumeProtocolBudget(viewer, "read", true);
    }
    const blocked = await externalBlockIds(viewer);
    if (
      blocked.has(mastodonActorForPost(uri) ?? "") ||
      (await externalTargetHidden(uri))
    ) {
      throw new ProtocolGatewayError(404, "unavailable");
    }
    const detail = await readMastodonResource(
      { kind: kind === "post" || cursor ? "status" : "thread", uri },
      request.signal
    );
    if (!detail.post) {
      return unavailable();
    }
    const states = await externalPostStates([uri], viewer);
    const post = { ...detail.post, asm: states.get(uri) };
    if (post.media[0]?.type === "video") {
      const clips = await filterExternalMediaSafety([post], {
        feed: true,
        enqueue: false,
      });
      if (!clips.length) {
        if (!post.text.trim()) {
          return unavailable();
        }
        post.media = [];
      }
    }
    if (kind === "post") {
      return Response.json({ post });
    }
    const local = await externalComments(uri, cursor, viewer);
    const hidden = await hiddenExternalTargets(
      detail.items.map((item) => item.id)
    );
    const visible = new Set([uri]);
    const replies = detail.items.filter((reply) => {
      if (
        !visible.has(reply.replyTo ?? "") ||
        blocked.has(reply.author.id) ||
        hidden.has(reply.id)
      ) {
        return false;
      }
      visible.add(reply.id);
      return true;
    });
    return Response.json({
      post,
      partial: detail.partial,
      comments: {
        partial: detail.partial,
        cursor: local.cursor,
        items: [
          ...mapExternalReplies(replies, uri),
          ...mapLocalComments(local.items),
        ],
      },
    });
  });
}
