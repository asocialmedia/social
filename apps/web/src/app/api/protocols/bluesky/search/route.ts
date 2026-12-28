import {
  hiddenExternalTargets,
  readNetworkPreferences,
  externalBlockIds,
} from "@asm/db";
import {
  defaultNetworkPreferences,
  blueskyLabelDecision,
} from "@asm/protocols/discovery";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import { externalNetworkPostAllowed } from "@/lib/posts/network-content-policy";
import {
  blueskyMediaIsExplicit,
  isExplicitTagOrTopic,
} from "@/lib/protocols/content-labels";
import { ProtocolGatewayError, protocolRoute } from "@/lib/protocols/gateway";
import { mastodonMatches } from "@/lib/protocols/mastodon-search";
import { readBlueskySearch } from "@/lib/protocols/service";
import { guestSearchBudget } from "@/lib/search/guest-budget";

export function GET(request: Request) {
  return protocolRoute(request, "search", async (id) => {
    const parsed = z
      .object({
        mixed: z.string().optional(),
        federated: z.string().optional(),
        source: z.string().optional(),
        kind: z.enum(["all", "user", "post"]).default("all"),
        q: z.string().trim().min(2).max(80),
      })
      .safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) {
      throw new ProtocolGatewayError(400, "invalid_query");
    }
    const budget = await guestSearchBudget(request);
    if (budget.response) {
      return budget.response;
    }

    const session = await getSessionFromApi();
    const settings = session?.user?.id
      ? await readNetworkPreferences(session.user.id)
      : null;
    const allowExplicit = Boolean(settings?.preferences.showExplicitContent);
    const preferences = settings?.preferences ?? defaultNetworkPreferences();

    const { q, kind, mixed, federated, source } = parsed.data;
    const only = source === "mastodon";
    const include = mixed === "1" && federated === "1";
    const [matches, primary] = await Promise.all([
      include
        ? mastodonMatches(q, kind, session?.user.id, request.signal, only)
        : { profiles: [], posts: [] },
      only
        ? null
        : readBlueskySearch(q, request.signal, id, kind).catch(
            (error: unknown) => {
              if (!include || request.signal.aborted) {
                throw error;
              }
              return {
                posts: [],
                profiles: [],
                unavailable: (["profiles", "posts"] as const).filter(
                  (part) =>
                    kind === "all" ||
                    (kind === "user") === (part === "profiles")
                ),
              };
            }
          ),
    ]);
    const raw = {
      posts: [...(primary?.posts ?? []), ...matches.posts],
      profiles: [...(primary?.profiles ?? []), ...matches.profiles],
      unavailable: primary?.unavailable ?? [],
    };
    const blocked = await externalBlockIds(session?.user.id);
    const hidden = await hiddenExternalTargets([
      ...raw.profiles.map((a) => a.id),
      ...raw.posts.flatMap((post) => [post.id, post.author.id]),
    ]);
    raw.profiles = raw.profiles.filter(
      (author) => !hidden.has(author.id) && !blocked.has(author.id)
    );
    raw.posts = raw.posts.filter(
      (post) =>
        !hidden.has(post.id) &&
        !hidden.has(post.author.id) &&
        !blocked.has(post.author.id) &&
        externalNetworkPostAllowed(post, preferences)
    );

    if (!allowExplicit) {
      raw.posts = raw.posts.filter((post) => !blueskyMediaIsExplicit(post));
      raw.profiles = raw.profiles.filter(
        (profile) =>
          !profile.labels.some((l) => isExplicitTagOrTopic(l)) &&
          !isExplicitTagOrTopic(profile.handle) &&
          !isExplicitTagOrTopic(profile.displayName) &&
          (!profile.description ||
            !isExplicitTagOrTopic(profile.description)) &&
          !blueskyMediaIsExplicit({ author: profile })
      );
    }

    raw.posts = raw.posts.map((post) => {
      if (
        post.source !== "bluesky" ||
        blueskyLabelDecision(post, preferences.blueskyLabels).visibility !==
          "warn"
      ) {
        return post;
      }
      return {
        ...post,
        author: {
          ...post.author,
          avatarUrl: undefined,
          bannerUrl: undefined,
          description: undefined,
          displayName: "Bluesky content warning",
        },
        text: "Bluesky content warning",
        segments: [],
        media: [],
        quote: undefined,
        externalLink: undefined,
        facets: undefined,
      };
    });
    return Response.json(raw, { headers: budget.headers });
  });
}
