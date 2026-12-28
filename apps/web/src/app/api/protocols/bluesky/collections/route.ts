import {
  externalFollowAuthors,
  externalPostStates,
  ExternalFollowError,
  hiddenExternalTargets,
  promotionPolicy,
  readNetworkPreferences,
  redis,
  setExternalFollow,
} from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import {
  externalAuthorSchema,
  externalNetworkPostAllowed,
  FEED_EVENTS_CHANNEL,
  generatorUri,
  isFeedPromotion,
  readJsonBounded,
  starterPackPreview,
  starterPackUri,
} from "@asm/protocols/discovery";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import { readExternalFeedback } from "@/lib/protocols/feedback";
import {
  consumeProtocolBudget,
  ProtocolGatewayError,
  protocolJsonBody,
  protocolRoute,
} from "@/lib/protocols/gateway";
import {
  readBlueskyProfileResource,
  verifyBlueskyFollowTarget,
} from "@/lib/protocols/service";
import { invalidateDiscoverySuggestions } from "@/lib/recommendations/suggestion-version";

async function viewer(write = false) {
  const session = await getSessionFromApi();
  if (!session?.user.id) {
    throw new ProtocolGatewayError(401, "authentication_required");
  }
  await consumeProtocolBudget(
    session.user.id,
    write ? "feedback" : "read",
    true
  );
  return session.user.id;
}

async function readPack(userId: string, uri: string, signal: AbortSignal) {
  const service = process.env.PROTOCOLS_SERVICE_URL;
  const token = process.env.PROTOCOLS_INTERNAL_TOKEN;
  if (!service || !token) {
    throw new ProtocolGatewayError(503, "not_configured");
  }
  const url = new URL("/v1/bluesky/starter-pack", service);
  url.searchParams.set("uri", uri);
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
  const response = await fetch(url, {
    cache: "no-store",
    headers: { authorization: `Bearer ${token}` },
    redirect: "error",
    signal: bounded,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new ProtocolGatewayError(
      response.status === 400 ? 400 : 503,
      "starter_pack_unavailable"
    );
  }
  const pack = starterPackPreview
    .extend({ members: z.array(externalAuthorSchema).max(150) })
    .parse(await readJsonBounded(response, 2 * 1024 * 1024, bounded));
  const [creator] = pack.uri.slice(5).split("/");
  if (
    !creator ||
    !creator.startsWith("did:") ||
    (uri.startsWith("at://did:") && pack.uri !== uri)
  ) {
    throw new ProtocolGatewayError(503, "invalid_starter_pack");
  }
  const [hidden, excluded, existing] = await Promise.all([
    hiddenExternalTargets([
      creator,
      ...pack.members.map((member) => member.id),
    ]),
    readExternalFeedback(userId, true),
    externalFollowAuthors(userId),
  ]);
  if (hidden.has(creator) || excluded.has(`author:${creator}`)) {
    throw new ProtocolGatewayError(404, "unavailable");
  }
  const followed = new Set(existing.map((author) => author.did));
  return {
    ...pack,
    members: pack.members.filter(
      (member) =>
        member.source === "bluesky" &&
        !hidden.has(member.id) &&
        !excluded.has(`author:${member.id}`) &&
        !followed.has(member.id)
    ),
  };
}

function postTargets(post: ExternalPost): string[] {
  return [
    post.id,
    post.author.id,
    ...(post.quote ? postTargets(post.quote) : []),
  ];
}

export function GET(request: Request) {
  return protocolRoute(request, "discovery", async (id) => {
    const userId = await viewer();
    const params = new URL(request.url).searchParams;
    const pack = starterPackUri.safeParse(params.get("pack"));
    if (pack.success) {
      return Response.json(
        starterPackPreview.parse(
          await readPack(userId, pack.data, request.signal)
        )
      );
    }
    const feed = generatorUri.safeParse(params.get("feed"));
    const cursor = params.get("cursor");
    if (!feed.success || (cursor?.length ?? 0) > 4096) {
      throw new ProtocolGatewayError(400, "invalid_collection");
    }
    const { preferences } = await readNetworkPreferences(userId);
    const query = new URLSearchParams({ feed: feed.data, limit: "25" });
    if (cursor) {
      query.set("cursor", cursor);
    }
    const page = await readBlueskyProfileResource(
      "feed",
      query,
      request.signal,
      id,
      preferences.showExplicitContent,
      preferences.blueskyLabels
    );
    if (!("items" in page)) {
      throw new ProtocolGatewayError(503, "invalid_response");
    }
    const [hidden, excluded, policy] = await Promise.all([
      hiddenExternalTargets(page.items.flatMap(postTargets)),
      readExternalFeedback(userId, true),
      promotionPolicy(page.items, userId),
    ]);
    const visible = page.items.filter(
      (post) =>
        externalNetworkPostAllowed(post, preferences) &&
        !policy.suppressed.has(post.id) &&
        !isFeedPromotion(post) &&
        postTargets(post).every(
          (target) =>
            !hidden.has(target) &&
            !excluded.has(`author:${target}`) &&
            !excluded.has(`post:${target}`)
        )
    );
    const states = await externalPostStates(
      visible.map((post) => post.id),
      userId
    );
    return Response.json({
      cursor: page.cursor === cursor ? null : page.cursor,
      items: visible.map((post) => ({ ...post, asm: states.get(post.id) })),
    });
  });
}

const batch = z
  .object({
    uri: starterPackUri,
    actors: z.array(z.string().max(2048)).min(1).max(10),
  })
  .strict();

export function POST(request: Request) {
  return protocolRoute(request, "feedback", async () => {
    const userId = await viewer(true);
    const parsed = batch.safeParse(await protocolJsonBody(request, 24_000));
    if (!parsed.success) {
      throw new ProtocolGatewayError(400, "invalid_pack");
    }
    const { actors, uri } = parsed.data;
    const pack = await readPack(userId, uri, request.signal);
    const selected = pack.members.filter((member) =>
      actors.includes(member.id)
    );
    const bounded = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(7500),
    ]);
    const checked = await Promise.allSettled(
      selected.map((member) => verifyBlueskyFollowTarget(member.id, bounded))
    );
    const retryable: string[] = [];
    let followed = 0;
    let full = false;
    try {
      for (const [index, member] of selected.entries()) {
        request.signal.throwIfAborted();
        const check = checked[index];
        if (check.status === "rejected") {
          if (
            !(check.reason instanceof ProtocolGatewayError) ||
            check.reason.code !== "author_inactive"
          ) {
            retryable.push(member.id);
          }
          continue;
        }
        try {
          // The existing follow transaction serializes the account cap and block checks.
          // oxlint-disable-next-line no-await-in-loop
          await setExternalFollow(userId, member.id, true, member);
          followed += 1;
        } catch (error) {
          if (!(error instanceof ExternalFollowError)) {
            throw error;
          }
          if (error.code === "follow_limit") {
            full = true;
            break;
          }
          if (!["author_inactive", "author_blocked"].includes(error.code)) {
            throw new ProtocolGatewayError(error.status, error.code);
          }
        }
      }
    } finally {
      if (followed) {
        await Promise.allSettled([
          invalidateDiscoverySuggestions(userId),
          redis.publish(
            FEED_EVENTS_CHANNEL,
            JSON.stringify({ source: "bluesky-following", viewerId: userId })
          ),
        ]);
      }
    }
    return Response.json({
      followed,
      full,
      skipped: actors.length - followed - retryable.length,
      ...(retryable.length ? { retryable } : {}),
    });
  });
}
