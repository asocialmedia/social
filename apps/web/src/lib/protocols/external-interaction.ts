import {
  externalTargetHidden,
  hasSafetyRestriction,
  externalBlockIds,
  findExternalPost,
  mutateExternalPost,
  ExternalInteractionError,
  prisma,
  getNetworkPersona,
  networkContentTopics,
  recordNetworkSignal,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import { externalPostTopics } from "@asm/protocols/contracts";
import {
  externalMutationSchema,
  externalObjectIdentity,
  mastodonMutationSchema,
} from "@asm/protocols/discovery";

import { getSessionFromApi } from "@/lib/auth/session";
import { consumeExternalCreationBudget } from "@/lib/protocols/budget";
import {
  consumeProtocolBudget,
  ProtocolGatewayError,
  protocolJsonBody,
  protocolRoute,
} from "@/lib/protocols/gateway";
import { readMastodonResource } from "@/lib/protocols/mastodon-service";
import { notifyMastodonChange } from "@/lib/protocols/mastodon-sync";
import { readBlueskyPosts, readBlueskyThread } from "@/lib/protocols/service";

export function externalInteraction(
  request: Request,
  provider: "bluesky" | "mastodon"
) {
  return protocolRoute(request, "feedback", async (requestId) => {
    const session = await getSessionFromApi();
    if (!session?.user.id) {
      throw new ProtocolGatewayError(401, "sign_in_required");
    }
    await consumeProtocolBudget(session.user.id, "feedback", true);
    const parsed = (
      provider === "mastodon" ? mastodonMutationSchema : externalMutationSchema
    ).safeParse(await protocolJsonBody(request, 8192));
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
      (excludedAuthors.has(externalObjectIdentity(input.uri)?.actor ?? "") ||
        (await externalTargetHidden(input.uri)))
    ) {
      throw new ProtocolGatewayError(403, "author_blocked");
    }
    if (needsPost) {
      await consumeExternalCreationBudget(session.user.id);
    }

    let post: ExternalPost | undefined;
    if (needsPost && provider === "mastodon") {
      const resource = await readMastodonResource(
        { kind: "status", uri: input.uri },
        request.signal
      );
      post = resource.post ?? undefined;
      if (!post) {
        throw new ProtocolGatewayError(410, "source_unavailable");
      }
    } else if (needsPost) {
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

      if (provider === "mastodon") {
        await notifyMastodonChange(session.user.id);
        return Response.json(result);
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
