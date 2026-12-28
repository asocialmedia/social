import {
  hiddenExternalTargets,
  externalBlockIds,
  promotionPolicy,
  externalPostStates,
  filterExternalMediaSafety,
} from "@asm/db";
import {
  isFeedPromotion,
  blueskyLabelDecision,
} from "@asm/protocols/discovery";

import { getSessionFromApi } from "@/lib/auth/session";
import { externalNetworkPostAllowed } from "@/lib/posts/network-content-policy";
import { readExternalFeedback } from "@/lib/protocols/feedback";
import { readFollowingFeed } from "@/lib/protocols/following-feed";
import {
  consumeProtocolBudget,
  ProtocolGatewayError,
  protocolRoute,
} from "@/lib/protocols/gateway";
import { networkFeedContext } from "@/lib/recommendations/network-context";

export function GET(request: Request) {
  return protocolRoute(request, "discovery", async (id) => {
    const session = await getSessionFromApi();
    if (!session?.user.id) {
      throw new ProtocolGatewayError(401, "authentication_required");
    }
    await consumeProtocolBudget(session.user.id, "read", true);
    const network = await networkFeedContext(session.user.id);
    const query = new URL(request.url).searchParams;
    const federated =
      process.env.ASM_MASTODON_READS !== "0" &&
      query.get("mixed") === "1" &&
      query.get("federated") === "1";
    const mastodonOnly = query.get("source") === "mastodon";
    if (mastodonOnly && !federated) {
      return Response.json({ items: [], cursor: null, partial: false });
    }
    const page = await readFollowingFeed(
      session.user.id,
      query.get("cursor") ?? undefined,
      request.signal,
      id,
      String(network.revision),
      query.get("refresh") === "1",
      network.preferences.showExplicitContent,
      false,
      mastodonOnly ? "mastodon" : federated,
      network.preferences.blueskyLabels
    );
    const [excluded, blocked] = await Promise.all([
      readExternalFeedback(session.user.id),
      externalBlockIds(session.user.id),
    ]);
    const combined = page.items.filter((post) => !blocked.has(post.author.id));
    const visible = await filterExternalMediaSafety(combined, {
      feed: true,
      includeExplicit: network.preferences.showExplicitContent,
    });
    const policy = await promotionPolicy(visible, session.user.id);
    const hidden = await hiddenExternalTargets(
      visible.flatMap((post) => [post.id, post.author.id])
    );
    const items = visible.filter(
      (post) =>
        (query.get("content") !== "video" ||
          (post.media.some((asset) => asset.type === "video") &&
            blueskyLabelDecision(post, network.preferences.blueskyLabels)
              .visibility === "show")) &&
        (post.source !== "mastodon" ||
          post.media[0]?.type !== "video" ||
          query.get("clips") === "1") &&
        !hidden.has(post.id) &&
        !hidden.has(post.author.id) &&
        !policy.suppressed.has(post.id) &&
        !isFeedPromotion(post) &&
        !excluded.has(`post:${post.id}`) &&
        !excluded.has(`author:${post.author.id}`) &&
        externalNetworkPostAllowed(
          post,
          network.preferences,
          network.topicScope
        )
    );
    const states = await externalPostStates(
      items.map((post) => post.id),
      session.user.id
    );
    return Response.json({
      ...page,
      items: items.map((post) => ({ ...post, asm: states.get(post.id) })),
    });
  });
}
