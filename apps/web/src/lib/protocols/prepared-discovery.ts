import { createHash } from "node:crypto";

import {
  hiddenExternalTargets,
  filterExternalMediaSafety,
  networkLanguageMatches,
  preparationKey,
  promotionPolicy,
  redis,
  scheduledPermutation,
} from "@asm/db";
import type { RefreshOptions } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import {
  FEED_EVENTS_CHANNEL,
  abortable,
  discoveryContentSchema,
  discoveryLocaleSchema,
  externalNetworkPostRecommended,
  externalNetworkPostAllowed,
  externalPostSchema,
  mastodonPostId,
  mastodonOriginLimit,
  legacyMastodonOriginLimit,
  mastodonDiscoveryInstances,
  isFeedPromotion,
  isExternalTrendingPost,
  matchesAvoidedTopic,
} from "@asm/protocols/discovery";
import type { DiscoveryContent } from "@asm/protocols/discovery";
import { metrics } from "@opentelemetry/api";
import { z } from "zod";

import { networkFeedContext } from "@/lib/recommendations/network-context";
import type { NetworkFeedContext } from "@/lib/recommendations/network-context";

import { explorationMode } from "./exploration";
import {
  discoveryTopics,
  isRelatedFeedPost,
  localDiscoveryTopics,
  relatedFeedTopics,
  scheduleExternalForViewer,
} from "./recommendations";
import { blueskySource, mastodonSource } from "./source-adapters";

const meter = metrics.getMeter("asm-web");
const lookups = meter.createCounter("asm.feed.prepared.lookups");
const age = meter.createHistogram("asm.feed.prepared.age", { unit: "ms" });
const ids = z.array(z.string().min(1).max(2300));
// Preserve the wire limits of the two previous three-origin deployments.
const legacyReferenceLimit = legacyMastodonOriginLimit * 3;
const previousReferenceLimit = 40 * 3;
const compatibleLimit = 40 * 5;
const referenceLimit = mastodonOriginLimit * mastodonDiscoveryInstances.length;
const preparedReferences = z.array(
  z.object({
    source: z.literal("mastodon"),
    id: mastodonPostId,
    revision: z.iso.datetime({ offset: true }),
  })
);
const snapshot = z.object({
  at: z.number().finite(),
  primary: ids.max(20),
  federated: preparedReferences.max(legacyReferenceLimit).default([]),
  additionalFederated: preparedReferences
    .max(previousReferenceLimit - legacyReferenceLimit)
    .default([]),
  extendedFederated: preparedReferences
    .max(compatibleLimit - previousReferenceLimit)
    .default([]),
  directoryFederated: preparedReferences
    .max(referenceLimit - compatibleLimit)
    .default([]),
  related: ids.max(236),
  cursor: z.uuid().nullable(),
  partial: z.boolean(),
  relatedPartial: z.boolean().default(true),
});

export function focusedDiscoveryTopics(context: NetworkFeedContext) {
  return discoveryTopics(
    context.profile,
    context.selected.interests,
    context.topicScope
  ).filter(
    (topic) =>
      !matchesAvoidedTopic(topic, [topic], context.preferences.avoidedTopics)
  );
}

export function discoveryActivity(
  userId: string,
  context: NetworkFeedContext,
  locale: string,
  content: DiscoveryContent,
  mode: "trending" | "personalized" = "personalized",
  federated = false
): RefreshOptions {
  const bluesky = {
    ...(federated ? { federated: true as const } : {}),
    profile: context.selected.id,
    locale,
    content,
    ...(mode === "trending" ? { mode } : {}),
  };
  return {
    userId,
    bluesky,
    pageSize: 20,
    // Bind the cursor to actual retrieval terms, including learned topics and aliases.
    networkScope: createHash("sha256")
      .update(
        JSON.stringify([
          "bluesky-v1",
          bluesky,
          context.revision,
          context.preferences.contentLanguages,
          context.preferences.language,
          context.preferences.avoidedTopics,
          context.selected.interests,
          explorationMode(context.selected),
          context.preferences.showExplicitContent,
          focusedDiscoveryTopics(context).toSorted(),
          relatedFeedTopics(context).slice(0, 15).toSorted(),
        ])
      )
      .digest("hex"),
  };
}

const snapshotKey = (options: RefreshOptions) =>
  `${preparationKey(options)}:bluesky`;

// Hydrate only the requested slice from the authoritative inventory, including every deletion fence.
// A snapshot contains references only. Losing Redis or the underlying post cannot revive a cached copy.
async function currentPosts(requested: string[], explicit: boolean) {
  if (!requested.length) {
    return [];
  }
  const oldest = Date.now() - 600_000;
  const readBucket = async (prefix: string) => {
    const rows = await redis.eval(
      `
local result={}
for i=2,#ARGV do
 local id=ARGV[i]
 local author=string.match(id,'^at://([^/]+)/') or ''
 local at=tonumber(redis.call('ZSCORE',KEYS[1],id) or '0')
 local fence=math.max(tonumber(redis.call('HGET',KEYS[3],id) or '0'),tonumber(redis.call('HGET',KEYS[3],author) or '0'))
 local value=''
 if at>tonumber(ARGV[1]) and at>fence then
   value=redis.call('HGET',KEYS[2],id) or ''
 end
 result[#result+1]={at,fence,value}
end
return result`,
      3,
      `${prefix}:time`,
      `${prefix}:posts`,
      `${prefix}:invalidated`,
      oldest,
      ...requested
    );
    return z
      .array(z.tuple([z.number(), z.number(), z.string()]))
      .length(requested.length)
      .parse(rows);
  };
  // The coordinator merges both buckets for opted-in readers. Honor the newer fence from either.
  const [standard, extended] = await Promise.all([
    readBucket("asm:protocols:{inventory:v2}"),
    explicit ? readBucket("asm:protocols:{inventory:explicit:v2}") : undefined,
  ]);
  const posts: ExternalPost[] = [];
  const seen = new Set<string>();
  for (const [index, row] of standard.entries()) {
    const other = extended?.[index];
    const fence = Math.max(row[1], other?.[1] ?? 0);
    const [at, , raw] = other?.[2] ? other : row;
    if (!raw || at <= fence) {
      continue;
    }
    const parsed = externalPostSchema.safeParse(JSON.parse(raw));
    if (
      parsed.success &&
      parsed.data.id === requested[index] &&
      !seen.has(parsed.data.id)
    ) {
      seen.add(parsed.data.id);
      posts.push(parsed.data);
    }
  }
  return posts;
}

async function load(
  options: RefreshOptions,
  context: NetworkFeedContext,
  limit: number
) {
  const serialized = await redis.get(snapshotKey(options));
  if (!serialized) {
    return null;
  }
  const saved = snapshot.parse(JSON.parse(serialized));
  const elapsed = Date.now() - saved.at;
  if (elapsed < 0 || elapsed > 90_000) {
    return null;
  }
  const primary = new Set(saved.primary);
  const posts = await currentPosts(
    [...saved.primary, ...saved.related.slice(0, limit)],
    context.preferences.showExplicitContent
  );
  const items = posts.filter((post) => primary.has(post.id));
  if (
    (!items.length && !saved.federated.length) ||
    items.length !== primary.size
  ) {
    return null;
  }
  return {
    at: saved.at,
    federated: [
      ...saved.federated,
      ...saved.additionalFederated,
      ...saved.extendedFederated,
      ...saved.directoryFederated,
    ],
    page: { items, cursor: saved.cursor, partial: saved.partial },
    related: posts.filter((post) => !primary.has(post.id)),
    relatedPartial:
      saved.relatedPartial ||
      posts.length < primary.size + Math.min(saved.related.length, limit),
  };
}

export async function preparedDiscovery(
  options: RefreshOptions,
  context: NetworkFeedContext,
  sidebar = false
) {
  const result = await abortable(
    load(options, context, sidebar ? 60 : 20),
    AbortSignal.timeout(100)
  ).catch(() => null);
  const feed = options.bluesky?.mode === "trending" ? "home-trending" : "home";
  const surface = sidebar ? "trending" : feed;
  lookups.add(1, { surface, outcome: result ? "hit" : "miss" });
  if (result) {
    age.record(Date.now() - result.at, { surface });
  }
  return result;
}

export async function prepareDiscovery(options: RefreshOptions) {
  if (!options.bluesky) {
    return false;
  }
  const mode = options.bluesky.mode ?? "personalized";
  const locale = discoveryLocaleSchema.parse(options.bluesky.locale);
  const content = discoveryContentSchema.parse(options.bluesky.content);
  const context = await networkFeedContext(
    options.userId,
    options.bluesky.profile
  );
  const key = snapshotKey(options);
  if (
    key !==
    snapshotKey(
      discoveryActivity(
        options.userId,
        context,
        locale,
        content,
        mode,
        options.bluesky.federated
      )
    )
  ) {
    return false;
  }
  const owner = crypto.randomUUID();
  const lease = `${key}:lease`;
  if ((await redis.set(lease, owner, "EX", 15, "NX")) !== "OK") {
    return false;
  }
  const at = Date.now();
  const topics = focusedDiscoveryTopics(context);
  const neighbors = localDiscoveryTopics(
    context,
    relatedFeedTopics(context)
  ).slice(0, 15);
  const signal = AbortSignal.timeout(3000);
  const read = (terms: string[]) =>
    blueskySource.discover(
      {
        mode,
        locale,
        topics: terms,
        includeExplicit: context.preferences.showExplicitContent,
        content,
        inventoryOnly: true,
      },
      { signal, requestId: crypto.randomUUID() }
    );
  const [page, extra, previous, supplement] = await Promise.all([
    read(topics),
    Promise.all(
      Array.from({ length: Math.ceil(neighbors.length / 5) }, (_, i) =>
        read(neighbors.slice(i * 5, i * 5 + 5)).catch(() => null)
      )
    ),
    load(options, context, 236).catch(() => null),
    options.bluesky.federated
      ? mastodonSource
          .discover(undefined, { signal: AbortSignal.timeout(250) })
          .catch(() => null)
      : null,
  ]);
  const federated = supplement?.items ?? [];
  if (
    (!page.items.length && !federated.length) ||
    (page.partial && previous && page.items.length < previous.page.items.length)
  ) {
    return false;
  }
  const consumed = new Set(page.items.map((post) => post.id));
  const pool = new Map<string, ExternalPost>();
  for (const post of [
    ...extra.flatMap((batch) => batch?.items ?? []),
    ...(previous?.related ?? []),
  ]) {
    if (pool.size >= 236) {
      break;
    }
    if (
      !consumed.has(post.id) &&
      !pool.has(post.id) &&
      !isFeedPromotion(post) &&
      (mode !== "trending" || isExternalTrendingPost(post)) &&
      externalNetworkPostAllowed(
        post,
        context.preferences,
        context.topicScope
      ) &&
      isRelatedFeedPost(post, context, neighbors)
    ) {
      pool.set(post.id, post);
    }
  }
  // The cursor still covers all primary rows. An ineligible primary must
  // never be reintroduced by a previous snapshot or a related-topic batch.
  const primaryPosts = page.items.filter(
    (post) =>
      !isFeedPromotion(post) &&
      (mode !== "trending" || isExternalTrendingPost(post))
  );
  const { suppressed } = await promotionPolicy(
    [...primaryPosts, ...pool.values(), ...federated],
    options.userId
  );
  const primary = primaryPosts
    .filter((post) => !suppressed.has(post.id))
    .map((post) => post.id);
  if (!primary.length && !federated.length) {
    return false;
  }
  const ordered = await scheduleExternalForViewer(
    [
      ...federated.filter(
        (post) =>
          !isFeedPromotion(post) &&
          (mode !== "trending" || isExternalTrendingPost(post)) &&
          (externalNetworkPostRecommended(
            post,
            context.preferences,
            context.selected.interests,
            context.topicScope
          ) ||
            (isRelatedFeedPost(post, context, neighbors) &&
              externalNetworkPostAllowed(
                post,
                context.preferences,
                context.topicScope
              )))
      ),
      ...pool.values(),
    ]
      .filter((post) => !suppressed.has(post.id))
      .slice(0, Math.max(256, referenceLimit)),
    context.profile,
    // Both pools have passed their topic gate. A second neighbor-only gate drops direct matches.
    {
      locale,
      mode,
      interests: neighbors,
      allowExploration: true,
      video: content === "video",
    },
    (payload, size) => scheduledPermutation(payload, size, true, options.userId)
  );
  const references = ordered
    .filter((post) => post.source === "mastodon")
    .map(({ id, source, revision }) => ({ id, source, revision }));
  if (!primary.length && !references.length) {
    return false;
  }
  // This is a wake-up signal only. The normal route owns the final count.
  // Never enqueue media work or announce withheld rows from a background probe.
  const pending = [...primaryPosts, ...ordered.slice(0, 40)].filter(
    (post) =>
      !suppressed.has(post.id) &&
      (content !== "video" ||
        post.media.some((asset) => asset.type === "video")) &&
      networkLanguageMatches(
        post.text,
        post.languages,
        context.preferences.contentLanguages ?? [context.preferences.language]
      ) &&
      externalNetworkPostRecommended(
        post,
        context.preferences,
        context.selected.interests,
        context.topicScope
      )
  );
  const approved = await Promise.all([
    hiddenExternalTargets(pending.flatMap((post) => [post.id, post.author.id])),
    filterExternalMediaSafety(pending, { enqueue: false, feed: true }),
  ])
    .then(([hidden, visible]) =>
      visible
        .filter((post) => !hidden.has(post.id) && !hidden.has(post.author.id))
        .map((post) => createHash("sha256").update(post.id).digest("base64url"))
    )
    .catch(() => null);
  const value = snapshot.parse({
    at,
    primary,
    related: ordered
      .filter((post) => post.source === "bluesky")
      .map((post) => post.id),
    // Older web readers ignore the extra field and can still hydrate the primary page.
    federated: references.slice(0, legacyReferenceLimit),
    additionalFederated: references.slice(
      legacyReferenceLimit,
      previousReferenceLimit
    ),
    extendedFederated: references.slice(
      previousReferenceLimit,
      compatibleLimit
    ),
    directoryFederated: references.slice(compatibleLimit),
    cursor: page.cursor,
    partial: page.partial,
    relatedPartial: extra.some((batch) => !batch || batch.partial),
  });
  return (
    (await redis.eval(
      `
if redis.call('GET',KEYS[1])~=ARGV[1] then return 0 end
redis.call('SET',KEYS[2],ARGV[2],'EX',90)
if ARGV[3]~='' then
 local current=cjson.decode(ARGV[3])
 local initialized=redis.call('EXISTS',KEYS[3])==1
 local arrivals=0
 for _,id in ipairs(current) do
  if redis.call('ZSCORE',KEYS[3],id)==false then arrivals=arrivals+1 end
  redis.call('ZADD',KEYS[3],ARGV[6],id)
 end
 redis.call('ZREMRANGEBYRANK',KEYS[3],0,-201)
 redis.call('EXPIRE',KEYS[3],180)
 if initialized and arrivals>0 then redis.call('PUBLISH',ARGV[4],ARGV[5]) end
end
redis.call('EXPIRE',KEYS[1],5)
return 1`,
      3,
      lease,
      key,
      `${key}:accepted`,
      owner,
      JSON.stringify(value),
      approved ? JSON.stringify(approved) : "",
      FEED_EVENTS_CHANNEL,
      JSON.stringify({
        source: "bluesky",
        mode,
        locale,
        viewerId: options.userId,
      }),
      at
    )) === 1
  );
}
