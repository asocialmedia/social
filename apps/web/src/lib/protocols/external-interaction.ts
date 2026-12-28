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
  readNetworkPreferences,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import { externalPostTopics } from "@asm/protocols/contracts";
import {
  externalMutationSchema,
  externalPostSchema,
  blueskyLabelDecision,
  blueskyMediaIsExplicit,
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
import { notifyMastodonChange } from "@/lib/protocols/mastodon-sync";
import { blueskySource, socialSources } from "@/lib/protocols/source-adapters";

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
      input.expectedViewerId !== undefined &&
      input.expectedViewerId !== session.user.id
    ) {
      throw new ProtocolGatewayError(409, "account_changed");
    }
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
    if (needsPost) {
      const source = socialSources[provider];
      const context = { signal: request.signal, requestId };
      let current: ExternalPost | null;
      try {
        current = await source.lookup(input.uri, context);
      } catch (error) {
        if (provider === "mastodon" || request.signal.aborted) {
          throw error;
        }
        // A provider outage may use a retained Bluesky snapshot. A successful
        // lookup that withheld a post must never fall back to an older copy.
        const existing = await findExternalPost(input.uri);
        const retained = externalPostSchema.safeParse(existing?.snapshot);
        if (existing?.available && retained.success) {
          const { preferences } = await readNetworkPreferences(session.user.id);
          current =
            blueskyLabelDecision(retained.data, preferences.blueskyLabels)
              .visibility === "hide" ||
            (!preferences.showExplicitContent &&
              blueskyMediaIsExplicit(retained.data))
              ? null
              : retained.data;
        } else {
          const thread = await blueskySource
            .thread(input.uri, context, 0)
            .catch(() => null);
          current = thread?.post ?? null;
        }
      }
      if (!current || current.id !== input.uri) {
        throw new ProtocolGatewayError(410, "source_unavailable");
      }
      post = source.card(current);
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
            await blueskySource.write(
              session.user.id,
              { did: blueskyAccount.accountId, input, post },
              request.signal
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
