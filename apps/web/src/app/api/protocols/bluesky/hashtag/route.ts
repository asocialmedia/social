import {
  hiddenExternalTargets,
  promotionPolicy,
  readNetworkPreferences,
  externalBlockIds,
} from "@asm/db";
import {
  isFeedPromotion,
  defaultNetworkPreferences,
  normalizeHashtag,
  hasHashtag,
} from "@asm/protocols/discovery";

import { getSessionFromApi } from "@/lib/auth/session";
import { externalNetworkPostAllowed } from "@/lib/posts/network-content-policy";
import { ProtocolGatewayError, protocolRoute } from "@/lib/protocols/gateway";
import { mastodonMatches } from "@/lib/protocols/mastodon-search";
import { readBlueskyProfileResource } from "@/lib/protocols/service";
import { guestSearchBudget } from "@/lib/search/guest-budget";

export function GET(request: Request) {
  return protocolRoute(request, "search", async (id) => {
    const query = new URL(request.url).searchParams;
    const tag = normalizeHashtag(query.get("tag") ?? "");
    if (!tag || (query.get("cursor")?.length ?? 0) > 4096) {
      throw new ProtocolGatewayError(400, "invalid_query");
    }
    const budget = await guestSearchBudget(request);
    if (budget.response) {
      return budget.response;
    }
    const session = await getSessionFromApi();
    const settings = session?.user
      ? await readNetworkPreferences(session.user.id)
      : null;
    const preferences = settings?.preferences ?? defaultNetworkPreferences();
    const upstream = new URLSearchParams({ tag });
    if (query.get("cursor")) {
      upstream.set("cursor", query.get("cursor") ?? "");
    }
    const only = query.get("source") === "mastodon";
    const include =
      query.get("mixed") === "1" &&
      query.get("federated") === "1" &&
      !query.get("cursor");
    const [matches, result] = await Promise.all([
      include
        ? mastodonMatches(tag, "tag", session?.user.id, request.signal)
        : { posts: [] },
      only
        ? { items: [], cursor: null }
        : readBlueskyProfileResource(
            "hashtag",
            upstream,
            request.signal,
            id,
            preferences.showExplicitContent,
            preferences.blueskyLabels
          ).catch((error: unknown) => {
            if (!include || request.signal.aborted) {
              throw error;
            }
            return { items: [], cursor: null };
          }),
    ]);
    if (!("items" in result)) {
      throw new ProtocolGatewayError(503, "invalid_response");
    }
    const items = [
      ...result.items,
      ...matches.posts.slice(0, Math.max(0, 50 - result.items.length)),
    ];
    const blocked = await externalBlockIds(session?.user.id);
    const hidden = await hiddenExternalTargets(
      items.flatMap((post) => [post.id, post.author.id])
    );
    const policy = await promotionPolicy(items, session?.user.id);
    return Response.json(
      {
        ...result,
        items: items.filter(
          (post) =>
            !hidden.has(post.id) &&
            !hidden.has(post.author.id) &&
            !blocked.has(post.author.id) &&
            !policy.suppressed.has(post.id) &&
            !isFeedPromotion(post) &&
            hasHashtag(post, tag) &&
            externalNetworkPostAllowed(post, preferences)
        ),
      },
      { headers: budget.headers }
    );
  });
}
