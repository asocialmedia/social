import {
  externalTargetHidden,
  hiddenExternalTargets,
  externalBlockIds,
  externalComments,
  externalResponses,
  externalLibrary,
  externalPostStates,
  findExternalPost,
  refreshExternalPost,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import {
  externalUriSchema,
  externalObjectIdentity,
} from "@asm/protocols/discovery";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import {
  mapExternalReplies,
  mapLocalComments,
} from "@/lib/protocols/external-comments";
import { externalInteraction } from "@/lib/protocols/external-interaction";
import {
  consumeProtocolBudget,
  ProtocolGatewayError,
  protocolRoute,
} from "@/lib/protocols/gateway";
import { readMastodonResource } from "@/lib/protocols/mastodon-service";
import { readBlueskyPosts, readBlueskyThread } from "@/lib/protocols/service";

const commentCursor = z.object({ createdAt: z.iso.datetime(), id: z.uuid() });
const libraryCursor = z.object({
  externalPostId: z.string().regex(/^[a-f0-9]{64}$/),
  updatedAt: z.iso.datetime(),
});

async function readCurrent(
  uris: string[],
  request: Request,
  id: string,
  signal = request.signal
) {
  let posts: ExternalPost[];
  try {
    posts = uris.length ? await readBlueskyPosts(uris, signal, id) : [];
  } catch (error) {
    if (request.signal.aborted) {
      throw error;
    }
    return { posts: [], readSucceeded: false, verified: false };
  }
  const visible = new Set(posts.map((post) => post.id));
  const omitted = uris.filter((uri) => !visible.has(uri));
  if (!omitted.length) {
    return { posts, readSucceeded: true, verified: true };
  }
  try {
    const checked = await readBlueskyPosts(omitted, signal, id, false, true);
    return {
      posts: [...posts, ...checked],
      readSucceeded: true,
      verified: true,
    };
  } catch (error) {
    if (request.signal.aborted) {
      throw error;
    }
    return { posts, readSucceeded: true, verified: false };
  }
}

export function GET(request: Request) {
  return protocolRoute(request, "discovery", async (requestId) => {
    const query = new URL(request.url).searchParams;
    const session = await getSessionFromApi();
    const viewer = session?.user.id ?? "";
    if (viewer) {
      await consumeProtocolBudget(viewer, "read", true);
    }
    const blocked = await externalBlockIds(viewer);
    const kind = query.get("kind");
    const rawCursor = query.get("cursor");
    let cursor: unknown;
    if (rawCursor) {
      if (rawCursor.length > 512) {
        throw new ProtocolGatewayError(400, "invalid_cursor");
      }
      try {
        cursor = JSON.parse(rawCursor);
      } catch {
        throw new ProtocolGatewayError(400, "invalid_cursor");
      }
    }
    if (kind === "bookmarks" || kind === "amplified") {
      if (!viewer) {
        throw new ProtocolGatewayError(401, "sign_in_required");
      }
      const parsed = cursor ? libraryCursor.safeParse(cursor) : undefined;
      if (parsed && !parsed.success) {
        throw new ProtocolGatewayError(400, "invalid_cursor");
      }
      const page = await externalLibrary(
        viewer,
        kind,
        parsed?.data,
        query.get("federated") === "1"
      );
      const mastodonPosts = await Promise.all(
        page.items
          .filter(
            (item) => externalObjectIdentity(item.uri)?.source === "mastodon"
          )
          .map(async (item) => {
            try {
              const resource = await readMastodonResource(
                { kind: "status", uri: item.uri },
                request.signal
              );
              return resource.post;
            } catch {
              return null;
            }
          })
      );
      const source = await readCurrent(
        page.items
          .filter((item) => item.uri.startsWith("at://"))
          .map((item) => item.uri),
        request,
        requestId
      );
      const hidden = await hiddenExternalTargets(
        page.items.map((item) => item.uri)
      );
      const current: ExternalPost[] = [
        ...source.posts,
        ...mastodonPosts.flatMap((post) => (post ? [post] : [])),
      ];
      if (!source.readSucceeded) {
        throw new ProtocolGatewayError(503, "source_read_failed");
      }
      const byUri = new Map(current.map((post) => [post.id, post]));
      await Promise.all(
        page.items
          .filter((item) => source.verified || byUri.has(item.uri))
          .map((item) =>
            refreshExternalPost(item.uri, byUri.get(item.uri) ?? null)
          )
      );
      const states = await externalPostStates(
        current.map((post) => post.id),
        viewer
      );
      return Response.json({
        cursor: page.cursor,
        items: page.items
          .filter(
            (item) =>
              !hidden.has(item.uri) &&
              !blocked.has(externalObjectIdentity(item.uri)?.actor ?? "")
          )
          .map((item) => ({
            post: byUri.has(item.uri)
              ? { ...byUri.get(item.uri), asm: states.get(item.uri) }
              : null,
            uri: item.uri,
          })),
      });
    }
    const uri = externalUriSchema.safeParse(query.get("uri"));
    const parsed = cursor ? commentCursor.safeParse(cursor) : undefined;
    if (!uri.success || (parsed && !parsed.success)) {
      throw new ProtocolGatewayError(400, "invalid_query");
    }
    if (
      blocked.has(uri.data.split("/")[2]) ||
      (await externalTargetHidden(uri.data))
    ) {
      throw new ProtocolGatewayError(404, "unavailable");
    }
    if (kind === "responses") {
      return Response.json(
        await externalResponses(uri.data, viewer, parsed?.data)
      );
    }
    if (kind === "post") {
      const present = async (post: ExternalPost | null) => {
        if (!post || query.get("detail") !== "1") {
          return Response.json({ post });
        }
        const states = await externalPostStates([uri.data], viewer);
        return Response.json({ post: { ...post, asm: states.get(uri.data) } });
      };
      const signal = AbortSignal.any([
        request.signal,
        AbortSignal.timeout(2500),
      ]);
      const current = await readCurrent([uri.data], request, requestId, signal);
      if (current.verified) {
        return present(
          current.posts.find((post) => post.id === uri.data) ?? null
        );
      }
      if (current.readSucceeded) {
        throw new ProtocolGatewayError(503, "source_read_failed");
      }
      const thread = await readBlueskyThread(
        uri.data,
        0,
        AbortSignal.any([request.signal, AbortSignal.timeout(2500)]),
        requestId
      );
      if (thread.post?.id !== uri.data) {
        throw new ProtocolGatewayError(503, "source_read_failed");
      }
      return present(thread.post);
    }
    if (kind === "comments") {
      const local = await externalComments(uri.data, parsed?.data, viewer);
      let partial = false;
      let bskyReplies: ExternalPost[] = [];
      if (!parsed?.data) {
        try {
          const thread = await readBlueskyThread(
            uri.data,
            3,
            request.signal,
            requestId
          );
          bskyReplies = thread.replies;
        } catch (error) {
          if (request.signal.aborted) {
            throw error;
          }
          partial = true;
        }
      }
      const hidden = await hiddenExternalTargets(
        bskyReplies.map((reply) => reply.id)
      );
      return Response.json({
        ...(partial ? { partial: true } : {}),
        comments: {
          cursor: local.cursor,
          items: [
            ...mapExternalReplies(
              bskyReplies.filter(
                (reply) =>
                  !hidden.has(reply.id) && !blocked.has(reply.author.id)
              ),
              uri.data
            ),
            ...mapLocalComments(local.items),
          ],
        },
      });
    }
    const [posts, local, retained, thread] = await Promise.all([
      readCurrent([uri.data], request, requestId),
      externalComments(uri.data, parsed?.data, viewer),
      findExternalPost(uri.data),
      readBlueskyThread(uri.data, 3, request.signal, requestId).catch(
        (error) => {
          if (request.signal.aborted) {
            throw error;
          }
          return null;
        }
      ),
    ]);
    const verifiedThreadPost =
      !posts.readSucceeded && thread?.post?.id === uri.data
        ? thread.post
        : null;
    if (!posts.verified && !verifiedThreadPost) {
      throw new ProtocolGatewayError(503, "source_read_failed");
    }
    let post = posts.verified
      ? (posts.posts.find((entry) => entry.id === uri.data) ?? null)
      : verifiedThreadPost;
    if (post && thread?.post) {
      post = {
        ...post,
        upstreamCounts: thread.post.upstreamCounts,
      };
    }
    if (retained && posts.verified) {
      await refreshExternalPost(uri.data, post);
    }
    const states = await externalPostStates([uri.data], viewer);
    const hidden = await hiddenExternalTargets(
      thread?.replies.map((reply) => reply.id) ?? []
    );
    const bskyComments = thread
      ? mapExternalReplies(
          thread.replies.filter(
            (reply) => !hidden.has(reply.id) && !blocked.has(reply.author.id)
          ),
          uri.data
        )
      : [];
    const localComments = mapLocalComments(local.items);
    return Response.json({
      comments: {
        cursor: local.cursor,
        items: [...bskyComments, ...localComments],
      },
      post: post ? { ...post, asm: states.get(uri.data) } : null,
    });
  });
}

export function POST(request: Request) {
  return externalInteraction(request, "bluesky");
}
