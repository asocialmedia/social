import {
  externalBlockIds,
  filterExternalMediaSafety,
  externalTargetHidden,
  externalComments,
  externalResponses,
  externalPostStates,
  hiddenExternalTargets,
} from "@asm/db";
import { mastodonPostId, mastodonActorForPost } from "@asm/protocols/discovery";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import { explicitContentEnabled } from "@/lib/posts/explicit-content-enabled";
import {
  mapExternalReplies,
  mapLocalComments,
} from "@/lib/protocols/external-comments";
import { externalInteraction } from "@/lib/protocols/external-interaction";
import { readExternalFeedback } from "@/lib/protocols/feedback";
import {
  protocolRoute,
  ProtocolGatewayError,
  consumeProtocolBudget,
} from "@/lib/protocols/gateway";
import { readMastodonResource } from "@/lib/protocols/mastodon-service";
import { mastodonSource } from "@/lib/protocols/source-adapters";
import { readThreadWithFallback } from "@/lib/protocols/thread-fallback";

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
    const quotedBy = mastodonPostId.safeParse(params.get("quotedBy")).data;
    if (
      !uri ||
      ![null, "post", "comments", "reveal", "responses"].includes(kind) ||
      (params.has("quotedBy") &&
        (!quotedBy || quotedBy === uri || kind !== "post"))
    ) {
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
    if (kind === "reveal" || quotedBy) {
      const excluded = viewer
        ? await readExternalFeedback(viewer, true)
        : new Set<string>();
      for (const target of quotedBy ? [uri, quotedBy] : [uri]) {
        if (
          excluded.has(`post:${target}`) ||
          excluded.has(`author:${mastodonActorForPost(target)}`)
        ) {
          throw new ProtocolGatewayError(404, "unavailable");
        }
      }
      if (quotedBy) {
        if (await externalTargetHidden(quotedBy)) {
          return unavailable();
        }
        const parent = await readMastodonResource(
          { kind: "status", uri: quotedBy },
          request.signal
        );
        if (parent.post?.quotedUri !== uri) {
          return unavailable();
        }
      } else {
        const result = await readMastodonResource(
          { kind: "reveal", uri },
          request.signal
        );
        if (
          !result.post?.warning?.hasText ||
          !result.revealedText ||
          result.post.revision !== params.get("revision")
        ) {
          throw new ProtocolGatewayError(404, "unavailable");
        }
        if (
          result.post.warning.sensitive &&
          !(await explicitContentEnabled(viewer))
        ) {
          throw new ProtocolGatewayError(403, "sensitive_content");
        }
        return Response.json(
          { text: result.revealedText },
          { headers: { "Cache-Control": "private, no-store" } }
        );
      }
    }
    if (kind === "responses") {
      return Response.json(await externalResponses(uri, viewer, cursor));
    }
    const context = { signal: request.signal };
    const detail =
      kind === "post" || cursor
        ? {
            post: await mastodonSource.lookup(uri, context),
            replies: [],
            partial: undefined,
          }
        : await readThreadWithFallback(
            request.signal,
            (signal) => mastodonSource.thread(uri, { signal }),
            (signal) => mastodonSource.lookup(uri, { signal }),
            (error) =>
              error instanceof ProtocolGatewayError &&
              error.code === "mastodon_transport_failed"
          );
    if (!detail.post) {
      return unavailable();
    }
    const states = await externalPostStates([uri], viewer);
    const post = { ...detail.post, asm: states.get(uri) };
    if (post.media[0]?.type === "video") {
      const clips = await filterExternalMediaSafety([post], {
        feed: true,
        enqueueLimit: 1,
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
      detail.replies.map((item) => item.id)
    );
    const visible = new Set([uri]);
    const replies = detail.replies.filter((reply) => {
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
