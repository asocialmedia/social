import {
  externalFollowAuthors,
  externalFollowState,
  setExternalFollow,
  ExternalFollowError,
  redis,
  networkContentTopics,
  readNetworkPreferences,
  recordNetworkSignal,
  removeNetworkSignal,
  externalBlockIds,
  externalTargetHidden,
} from "@asm/db";
import {
  FEED_EVENTS_CHANNEL,
  mastodonAuthorId as did,
} from "@asm/protocols/discovery";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import {
  consumeProtocolBudget,
  ProtocolGatewayError,
  protocolJsonBody,
  protocolRoute,
} from "@/lib/protocols/gateway";
import { readMastodonResource } from "@/lib/protocols/mastodon-service";
import { notifyMastodonChange } from "@/lib/protocols/mastodon-sync";
import { invalidateDiscoverySuggestions } from "@/lib/recommendations/suggestion-version";

const mutation = z.strictObject({ active: z.boolean(), actor: did });

export function GET(request: Request) {
  return protocolRoute(request, "discovery", async () => {
    const session = await getSessionFromApi();
    const actor = new URL(request.url).searchParams.get("actor");
    if (actor) {
      const parsed = did.safeParse(actor);
      if (!parsed.success) {
        throw new ProtocolGatewayError(400, "invalid_actor");
      }
      return Response.json({
        following: session?.user.id
          ? await externalFollowState(session.user.id, parsed.data)
          : false,
      });
    }
    if (!session?.user.id) {
      throw new ProtocolGatewayError(401, "authentication_required");
    }
    return Response.json({
      authors: await externalFollowAuthors(session.user.id, "mastodon"),
    });
  });
}

export function POST(request: Request) {
  return protocolRoute(request, "feedback", async () => {
    const session = await getSessionFromApi();
    if (!session?.user.id) {
      throw new ProtocolGatewayError(401, "authentication_required");
    }
    const parsed = mutation.safeParse(await protocolJsonBody(request, 4096));
    if (!parsed.success) {
      throw new ProtocolGatewayError(400, "invalid_follow");
    }
    await consumeProtocolBudget(session.user.id, "feedback", true);
    const { actor, active } = parsed.data;
    // Removal works even when the author has disappeared or upstream is down.
    const creating =
      active && !(await externalFollowState(session.user.id, actor));
    const blocked = creating
      ? await externalBlockIds(session.user.id)
      : undefined;
    if (
      creating &&
      (blocked?.has(actor) || (await externalTargetHidden(actor)))
    ) {
      throw new ProtocolGatewayError(403, "author_blocked");
    }
    const resource = creating
      ? await readMastodonResource({ kind: "profile", actor }, request.signal)
      : undefined;
    const author = resource?.author;
    if (creating && !author) {
      throw new ProtocolGatewayError(410, "source_unavailable");
    }
    try {
      const following = await setExternalFollow(
        session.user.id,
        actor,
        active,
        author
      );
      // Following expresses deliberate author interest; it must also teach the active persona.
      const settings = await readNetworkPreferences(session.user.id);
      const documentId = `follow:mastodon:${actor}`;
      if (creating && author) {
        await recordNetworkSignal(
          session.user.id,
          settings.preferences.activeProfileId,
          {
            authorId: `mastodon:${actor}`,
            createdAt: Date.now(),
            kind: "follow",
            tags: networkContentTopics(author.description ?? ""),
          },
          documentId,
          false,
          undefined,
          settings.revision
        ).catch(() => false);
      } else if (!active) {
        await Promise.all(
          settings.preferences.profiles.map((profile) =>
            removeNetworkSignal(
              session.user.id,
              profile.id,
              "follow",
              documentId
            ).catch(() => false)
          )
        );
      }
      await notifyMastodonChange(session.user.id);
      await invalidateDiscoverySuggestions(session.user.id);
      await redis
        .publish(
          FEED_EVENTS_CHANNEL,
          JSON.stringify({
            source: "mastodon-following",
            viewerId: session.user.id,
          })
        )
        .catch(() => null);
      return Response.json({ following });
    } catch (error) {
      if (error instanceof ExternalFollowError) {
        return Response.json({ error: error.code }, { status: error.status });
      }
      throw error;
    }
  });
}
