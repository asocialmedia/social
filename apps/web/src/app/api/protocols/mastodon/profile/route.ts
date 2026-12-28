import {
  filterExternalMediaSafety,
  promotionPolicy,
  externalBlockIds,
  externalTargetHidden,
  externalPostStates,
  hiddenExternalTargets,
} from "@asm/db";
import {
  filterExternalRecommendations,
  mastodonAuthorId,
  mastodonLocalId,
} from "@asm/protocols/discovery";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import { readExternalFeedback } from "@/lib/protocols/feedback";
import {
  protocolRoute,
  ProtocolGatewayError,
  consumeProtocolBudget,
} from "@/lib/protocols/gateway";
import { readMastodonResource } from "@/lib/protocols/mastodon-service";

export function GET(request: Request) {
  return protocolRoute(request, "discovery", async () => {
    const parsed = z
      .object({
        actor: mastodonAuthorId,
        cursor: mastodonLocalId.optional(),
        tab: z.enum(["posts", "replies", "media"]).optional(),
      })
      .safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) {
      throw new ProtocolGatewayError(400, "invalid_query");
    }
    const { actor, tab, cursor } = parsed.data;
    const session = await getSessionFromApi();
    const viewer = session?.user.id ?? "";
    if (viewer) {
      await consumeProtocolBudget(viewer, "read", true);
    }
    const blocked = await externalBlockIds(viewer);
    if (blocked.has(actor) || (await externalTargetHidden(actor))) {
      throw new ProtocolGatewayError(404, "unavailable");
    }
    const result = await readMastodonResource(
      tab
        ? {
            kind: "feed",
            actor,
            tab,
            cursor,
            boosts: tab === "posts" ? "1" : undefined,
          }
        : { kind: "profile", actor },
      request.signal
    );
    if (!tab) {
      return Response.json(result.author);
    }
    const ids = result.items.map((item) => item.id);
    const [hidden, states, excluded, policy] = await Promise.all([
      hiddenExternalTargets(
        result.items.flatMap((item) => [item.id, item.author.id])
      ),
      externalPostStates(ids, viewer),
      viewer ? readExternalFeedback(viewer) : new Set<string>(),
      promotionPolicy(result.items, viewer),
    ]);
    const visible = filterExternalRecommendations(
      result.items,
      excluded
    ).filter(
      (item) =>
        !hidden.has(item.id) &&
        !hidden.has(item.author.id) &&
        !blocked.has(item.author.id) &&
        !policy.suppressed.has(item.id)
    );
    const clips = await filterExternalMediaSafety(
      visible.filter((item) => item.media[0]?.type === "video"),
      { enqueueLimit: 4, feed: true }
    );
    return Response.json({
      cursor: result.cursor ?? null,
      items: visible
        .filter(
          (item) =>
            item.media[0]?.type !== "video" ||
            clips.some((clip) => clip.id === item.id)
        )
        .map((item) => ({ ...item, asm: states.get(item.id) })),
    });
  });
}
