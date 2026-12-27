import {
  hiddenExternalTargets,
  externalFollowAuthors,
  externalBlockIds,
  promotionPolicy,
  externalPostStates,
  filterExternalMediaSafety,
  redis,
} from "@asm/db";
import { isFeedPromotion } from "@asm/protocols/discovery";

import { getSessionFromApi } from "@/lib/auth/session";
import { externalNetworkPostAllowed } from "@/lib/posts/network-content-policy";
import { readExternalFeedback } from "@/lib/protocols/feedback";
import { readFollowingFeed } from "@/lib/protocols/following-feed";
import {
  consumeProtocolBudget,
  ProtocolGatewayError,
  protocolRoute,
} from "@/lib/protocols/gateway";
import { readMastodonCandidates } from "@/lib/protocols/mastodon-candidates";
import { networkFeedContext } from "@/lib/recommendations/network-context";

export function GET(request: Request) {
  return protocolRoute(request, "discovery", async (id) => {
    const session = await getSessionFromApi();
    if (!session?.user.id) {
      throw new ProtocolGatewayError(401, "authentication_required");
    }
    await consumeProtocolBudget(session.user.id, "read", true);
    const network = await networkFeedContext(session.user.id);
    const page = await readFollowingFeed(
      session.user.id,
      new URL(request.url).searchParams.get("cursor") ?? undefined,
      request.signal,
      id,
      String(network.revision),
      new URL(request.url).searchParams.get("refresh") === "1",
      network.preferences.showExplicitContent
    );
    const excluded = await readExternalFeedback(session.user.id);
    const query = new URL(request.url).searchParams;
    const federated =
      process.env.ASM_MASTODON_READS === "1" &&
      query.get("mixed") === "1" &&
      query.get("federated") === "1" &&
      !query.has("cursor");
    const authors = federated
      ? await externalFollowAuthors(session.user.id, "mastodon")
      : [];
    const following = new Set(authors.map((author) => author.did));
    const blocked = await externalBlockIds(session.user.id);
    const optional = following.size
      ? await readMastodonCandidates(redis, request.signal)
      : [];
    const combined = [
      ...page.items,
      ...optional
        .filter(
          (post) =>
            following.has(post.author.id) && !blocked.has(post.author.id)
        )
        .slice(0, Math.max(0, 50 - page.items.length)),
    ];
    const visible = await filterExternalMediaSafety(combined, {
      feed: true,
      includeExplicit: network.preferences.showExplicitContent,
    });
    const policy = await promotionPolicy(visible, session.user.id);
    const hidden = await hiddenExternalTargets(visible.map((post) => post.id));
    const items = visible.filter(
      (post) =>
        !hidden.has(post.id) &&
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
      items: (optional.length
        ? items.toSorted(
            (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
          )
        : items
      ).map((post) => ({ ...post, asm: states.get(post.id) })),
    });
  });
}
