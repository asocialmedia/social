import {
  externalTargetHidden,
  hiddenExternalTargets,
  hasSafetyRestriction,
  externalBlockIds,
  externalComments,
  externalResponses,
  externalLibrary,
  externalPostStates,
  findExternalPost,
  mutateExternalPost,
  refreshExternalPost,
  ExternalInteractionError,
  prisma,
  getNetworkPersona,
  networkContentTopics,
  recordNetworkSignal,
} from "@asm/db";
import type { PostData } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import { externalPostTopics } from "@asm/protocols/contracts";
import {
  externalMutationSchema,
  externalUriSchema,
} from "@asm/protocols/discovery";
import type { ExternalComment } from "@asm/protocols/discovery";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import { consumeExternalCreationBudget } from "@/lib/protocols/budget";
import {
  consumeProtocolBudget,
  ProtocolGatewayError,
  protocolJsonBody,
  protocolRoute,
} from "@/lib/protocols/gateway";
import { readBlueskyPosts, readBlueskyThread } from "@/lib/protocols/service";

const commentCursor = z.object({ createdAt: z.iso.datetime(), id: z.uuid() });
const libraryCursor = z.object({
  externalPostId: z.string().regex(/^[a-f0-9]{64}$/),
  updatedAt: z.iso.datetime(),
});

function mapBlueskyReplies(
  replies: ExternalPost[],
  rootUri: string
): ExternalComment[] {
  return replies.map((reply) => ({
    content: reply.text,
    createdAt: reply.createdAt,
    deleted: false,
    id: reply.id,
    parentId: reply.replyTo === rootUri ? null : (reply.replyTo ?? null),
    rootId: rootUri,
    source: "bluesky",
    uri: reply.id,
    user: {
      avatarUrl: reply.author.avatarUrl ?? null,
      displayName: reply.author.displayName || reply.author.handle,
      handle: reply.author.handle,
      id: reply.author.id,
      username: reply.author.handle,
    },
    userId: reply.author.id,
  }));
}

function mapLocalComments(
  items: {
    accountDeleted?: boolean;
    content: string;
    createdAt: string;
    deleted: boolean;
    id: string;
    user: {
      avatarUrl: string | null;
      displayName: string;
      id: string;
      username: string;
    } | null;
    userId: string | null;
  }[]
): ExternalComment[] {
  return items.map((comment) => ({
    accountDeleted: comment.accountDeleted,
    content: comment.content,
    createdAt: comment.createdAt,
    deleted: comment.deleted,
    id: comment.id,
    parentId: null,
    rootId: null,
    source: "asm",
    user: {
      avatarUrl: comment.user?.avatarUrl ?? null,
      displayName:
        comment.user?.displayName || comment.user?.username || "Deleted User",
      id: comment.user?.id ?? comment.userId ?? "",
      username: comment.user?.username || "deleted",
    },
    userId: comment.userId ?? "",
  }));
}

function mapResponsePosts(posts: PostData[]): ExternalComment[] {
  return posts.map((post) => ({
    content: post.content,
    createdAt: post.createdAt.toISOString(),
    deleted: false,
    id: post.id,
    parentId: null,
    rootId: null,
    source: "asm",
    user: {
      avatarUrl: post.user?.avatarUrl ?? null,
      displayName: post.user?.displayName || post.user?.username || "Unknown",
      id: post.user?.id ?? post.userId,
      username: post.user?.username || "unknown",
    },
    userId: post.userId,
  }));
}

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
      const page = await externalLibrary(viewer, kind, parsed?.data);
      const source = await readCurrent(
        page.items.map((item) => item.uri),
        request,
        requestId
      );
      const hidden = await hiddenExternalTargets(
        page.items.map((item) => item.uri)
      );
      const current = source.posts;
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
              !hidden.has(item.uri) && !blocked.has(item.uri.split("/")[2])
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
      let asmResponses: PostData[] = [];
      if (!parsed?.data) {
        const [threadResult, responsesResult] = await Promise.allSettled([
          readBlueskyThread(uri.data, 3, request.signal, requestId),
          externalResponses(uri.data, viewer),
        ]);
        partial =
          threadResult.status === "rejected" ||
          responsesResult.status === "rejected";
        if (threadResult.status === "fulfilled") {
          bskyReplies = threadResult.value.replies;
        } else if (request.signal.aborted) {
          throw threadResult.reason;
        }
        if (responsesResult.status === "fulfilled") {
          asmResponses = responsesResult.value.items;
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
            ...mapBlueskyReplies(
              bskyReplies.filter(
                (reply) =>
                  !hidden.has(reply.id) && !blocked.has(reply.author.id)
              ),
              uri.data
            ),
            ...mapLocalComments(local.items),
            ...mapResponsePosts(asmResponses),
          ],
        },
      });
    }
    const [posts, local, retained, thread, responsesResult] = await Promise.all(
      [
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
        parsed?.data
          ? Promise.resolve({ items: [] as PostData[] })
          : externalResponses(uri.data, viewer).catch(() => ({
              items: [] as PostData[],
            })),
      ]
    );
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
      ? mapBlueskyReplies(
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
        items: [
          ...bskyComments,
          ...localComments,
          ...mapResponsePosts(responsesResult.items),
        ],
      },
      post: post ? { ...post, asm: states.get(uri.data) } : null,
    });
  });
}

export function POST(request: Request) {
  return protocolRoute(request, "feedback", async (requestId) => {
    const session = await getSessionFromApi();
    if (!session?.user.id) {
      throw new ProtocolGatewayError(401, "sign_in_required");
    }
    await consumeProtocolBudget(session.user.id, "feedback", true);
    const parsed = externalMutationSchema.safeParse(
      await protocolJsonBody(request, 8192)
    );
    if (!parsed.success) {
      throw new ProtocolGatewayError(400, "invalid_interaction");
    }
    const input = parsed.data;
    if (
      input.action === "comment" &&
      (await hasSafetyRestriction(session.user.id, ["restrictComments"]))
    ) {
      throw new ProtocolGatewayError(403, "comments_restricted");
    }
    const needsPost =
      input.action === "comment" ||
      ((input.action === "amplify" || input.action === "bookmark") &&
        input.active);
    const excludedAuthors = await externalBlockIds(session.user.id);
    if (
      needsPost &&
      (excludedAuthors.has(input.uri.split("/")[2]) ||
        (await externalTargetHidden(input.uri)))
    ) {
      throw new ProtocolGatewayError(403, "author_blocked");
    }
    if (needsPost) {
      await consumeExternalCreationBudget(session.user.id);
    }

    let post: ExternalPost | undefined;
    if (needsPost) {
      try {
        const posts = await readBlueskyPosts(
          [input.uri],
          request.signal,
          requestId
        );
        post = posts.find((entry) => entry.id === input.uri);
      } catch {
        // Fallback to local DB snapshot or thread read
      }

      if (!post) {
        const existing = await findExternalPost(input.uri);
        if (existing?.snapshot) {
          post = existing.snapshot as unknown as ExternalPost;
        }
      }

      if (!post) {
        try {
          const thread = await readBlueskyThread(
            input.uri,
            0,
            request.signal,
            requestId
          );
          if (thread.post) {
            ({ post } = thread);
          }
        } catch {
          // Best effort
        }
      }

      if (!post) {
        const existing = await findExternalPost(input.uri);
        if (!existing) {
          throw new ProtocolGatewayError(410, "source_unavailable");
        }
      }
    }

    try {
      const result = await mutateExternalPost({
        ...input,
        post,
        userId: session.user.id,
      });
      if (post && needsPost) {
        try {
          const network = await getNetworkPersona(session.user.id);
          const kind = input.action === "bookmark" ? "bookmark" : "amplify";
          await recordNetworkSignal(
            session.user.id,
            network.selected.id,
            {
              authorId: `${post.source}:${post.author.id}`,
              createdAt: Date.now(),
              hasImage: post.media.some((media) => media.type === "image"),
              hasVideo: post.media.some((media) => media.type === "video"),
              kind: input.action === "comment" ? "comment" : kind,
              tags: networkContentTopics(
                `${post.text} ${post.media.map((media) => media.alt).join(" ")}`,
                externalPostTopics(post),
                post.languages
              ),
            },
            `${post.source}:${post.id}`
          );
        } catch {
          // A social action remains successful if optional recommendation learning is unavailable.
        }
      }

      let upstream: "synced" | "failed" | "not_linked" | undefined;
      if (
        input.action === "comment" ||
        input.action === "amplify" ||
        input.action === "bookmark"
      ) {
        try {
          const blueskyAccount = await prisma.orm.public.Accounts.where({
            providerId: "bluesky",
            userId: session.user.id,
          }).first();
          upstream = "not_linked";
          if (blueskyAccount?.idToken) {
            const { publishBlueskyInteraction } =
              await import("@/lib/protocols/oauth-publish");
            await publishBlueskyInteraction(
              session.user.id,
              blueskyAccount.accountId,
              input,
              post
            );
            upstream = "synced";
          }
        } catch {
          upstream = "failed";
        }
      }

      return Response.json({ ...result, upstream });
    } catch (error) {
      if (error instanceof ExternalInteractionError) {
        throw new ProtocolGatewayError(error.status, error.code);
      }
      throw error;
    }
  });
}
