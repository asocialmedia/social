import type { ExternalPost } from "@asm/protocols/contracts";
import {
  defaultNetworkPreferences,
  externalNetworkPostAllowed,
  mixedExternalPostSchema,
  networkPostAllowed,
  parseLemmyPost,
} from "@asm/protocols/discovery";
import { articleIdentity, sources } from "@asm/ui/lib/world-stories";
import { parseFeed } from "@asm/web/src/lib/world/parser";
import { z } from "zod";

const source = z.enum([
  "asm",
  "community",
  "video",
  "bluesky",
  "mastodon",
  "lemmy",
  "rss",
]);
const key = z.string().min(1).max(2048);
const instant = z.int().nonnegative();
const reference = z.strictObject({
  source,
  id: key,
  revision: key,
  policy: key,
  sequence: instant,
});
const event = reference.extend({
  observed: instant,
  verified: instant.nullable(),
  expires: instant,
  scope: z.enum(["public", "restricted", "withdrawn"]),
  payload: z.unknown().optional(),
});
const review = reference.extend({
  targets: z.array(key).min(1).max(17),
  state: z.enum(["safe", "explicit", "uncertain", "failed", "pending"]),
  assessed: instant,
  expires: instant,
});
const entry = reference.extend({ media: z.boolean() });
const request = z.strictObject({
  version: z.literal(1),
  at: instant,
  policy: key,
  events: z.array(event).max(4096),
  reviews: z.array(review).max(4096),
  inventory: z.array(entry).max(4096),
});
export type InventoryAudit = z.infer<typeof request>;
type Event = z.infer<typeof event>;
type Source = Event["source"];
type Reference = z.infer<typeof reference>;

const native = z.strictObject({
  id: key,
  userId: key,
  createdAt: instant,
  moderated: z.boolean(),
  banned: z.boolean(),
  content: z.string().max(16000),
  explicitContent: z.boolean(),
  community: z
    .strictObject({ id: key, public: z.boolean(), removed: z.boolean() })
    .nullable(),
  isGust: z.boolean(),
  rootPostId: key.nullable(),
  attachments: z
    .array(
      z.strictObject({
        id: key,
        ready: z.boolean(),
        type: z.enum(["IMAGE", "VIDEO"]),
      })
    )
    .max(8),
});
const issue = z.strictObject({
  outlet: z.enum(sources),
  xml: z.string().max(1_000_000),
});

// Native posts share a deletion namespace even when a new version changes surface.
function identity(row: Reference) {
  const namespace = ["community", "video"].includes(row.source)
    ? "asm"
    : row.source;
  return JSON.stringify([namespace, row.id]);
}
function version(row: Reference) {
  return JSON.stringify([
    row.source,
    row.id,
    row.sequence,
    row.revision,
    row.policy,
  ]);
}
interface Projection {
  published: number;
  actor: string;
  targets: string[];
  previewOnly: boolean;
  story?: string;
}

function project(row: Event): Projection | null {
  const preferences = defaultNetworkPreferences();
  if (row.source === "bluesky" || row.source === "mastodon") {
    if (
      typeof row.payload === "object" &&
      row.payload &&
      ("viewer" in row.payload ||
        ("visibility" in row.payload && row.payload.visibility !== "public"))
    )
      return null;
    const post: ExternalPost = mixedExternalPostSchema.parse(row.payload);
    if (
      post.source !== row.source ||
      post.id !== row.id ||
      post.revision !== row.revision ||
      post.asm ||
      post.networkRecommendationToken ||
      post.discoveryContext ||
      post.quote ||
      post.quotedUri ||
      post.warning ||
      post.unavailableQuote ||
      post.replyTo ||
      post.replyRoot ||
      post.boostedBy ||
      post.recommendationSources ||
      Date.parse(post.indexedAt) > row.observed ||
      !externalNetworkPostAllowed(post, preferences)
    )
      return null;
    if (
      post.source === "bluesky" &&
      !post.id.startsWith(`at://${post.author.id}/app.bsky.feed.post/`)
    )
      return null;
    const targets = post.media.flatMap((media) =>
      media.thumbnailUrl && media.thumbnailUrl !== media.url
        ? [media.url, media.thumbnailUrl]
        : [media.url]
    );
    if (post.externalLink?.thumbnailUrl)
      targets.push(post.externalLink.thumbnailUrl);
    return {
      published: Date.parse(post.createdAt),
      actor: post.author.id,
      targets,
      previewOnly: false,
    };
  }
  if (row.source === "lemmy") {
    const item = parseLemmyPost(row.payload)?.post;
    if (!item || item.id !== row.id || item.nsfw || !item.authorId) return null;
    return {
      published: Date.parse(item.published),
      actor: item.authorId,
      targets: item.image ? [item.image] : [],
      previewOnly: true,
    };
  }
  if (row.source === "rss") {
    const { outlet, xml } = issue.parse(row.payload);
    const matches = parseFeed(outlet, xml).filter(
      (item) => item.key === row.id
    );
    const [story] = matches;
    if (matches.length !== 1 || !story?.published) return null;
    return {
      published: story.published,
      actor: outlet,
      story: articleIdentity(story.url),
      targets: story.image ? [story.image] : [],
      previewOnly: true,
    };
  }
  const post = native.parse(row.payload);
  if (
    post.id !== row.id ||
    post.moderated ||
    post.banned ||
    post.community?.removed ||
    post.community?.public === false ||
    (post.isGust ? "video" : post.community ? "community" : "asm") !==
      row.source ||
    (post.isGust &&
      (post.rootPostId !== null ||
        !post.attachments.some((media) => media.type === "VIDEO"))) ||
    post.attachments.some((media) => !media.ready) ||
    !networkPostAllowed(post, preferences)
  )
    return null;
  return {
    published: post.createdAt,
    actor: post.userId,
    targets: post.attachments.map((item) => item.id),
    previewOnly: false,
  };
}

function newest<T>(
  rows: T[],
  keyOf: (row: T) => string,
  at: (row: T) => number,
  withdrawn?: (row: T) => boolean
) {
  const map = new Map<string, T>();
  const conflicts = new Set<string>();
  for (const row of rows) {
    const key = keyOf(row);
    const prior = map.get(key);
    if (
      !prior ||
      at(row) > at(prior) ||
      (at(row) === at(prior) && withdrawn?.(row))
    ) {
      map.set(key, row);
      conflicts.delete(key);
    } else if (
      at(row) === at(prior) &&
      !withdrawn?.(prior) &&
      JSON.stringify(row) !== JSON.stringify(prior)
    ) {
      conflicts.add(key);
    }
  }
  return { map, conflicts };
}

// Compare the candidate index with the authority at a single decision time.
// Keep raw source values only inside the invocation. No row is a display grant.
export function auditInventory(raw: unknown) {
  const parsed = request.safeParse(raw);
  if (!parsed.success)
    throw new Error("Invalid or oversized inventory comparison");
  const { events, reviews, at, policy, inventory } = parsed.data;
  const current = newest(
    events.filter((row) => row.observed <= at),
    identity,
    (row) => row.sequence,
    (row) => row.scope === "withdrawn"
  );
  const decisions = newest(
    reviews.filter((row) => row.assessed <= at),
    version,
    (row) => row.assessed
  );
  const groups = new Map<string, typeof inventory>();
  for (const row of inventory) {
    const group = groups.get(identity(row)) ?? [];
    group.push(row);
    groups.set(identity(row), group);
  }
  const counts = () => ({
    expected: 0,
    matched: 0,
    missing: 0,
    stale: 0,
    unexpected: 0,
    duplicates: 0,
    unsafeMedia: 0,
    withheldPreviews: 0,
  });
  const bySource = Object.fromEntries(
    source.options.map((name) => [name, counts()])
  ) as Record<Source, ReturnType<typeof counts>>;
  const losses: Record<string, number> = {};
  const reviewLosses: Record<string, number> = {};
  const stories = new Set<string>();
  const actors = new Set<string>();
  const ages: number[] = [];
  function check(row: Event) {
    if (current.conflicts.has(identity(row))) return "conflict";
    if (row.scope !== "public") return row.scope;
    if (row.policy !== policy) return "policy";
    if (row.verified === null || row.verified > at) return "unverified";
    if (
      row.expires <= at ||
      (row.source === "bluesky" && at - row.verified >= 600_000) ||
      (row.source === "rss" && at - row.verified >= 86_400_000)
    )
      return "expired";
    let projection: Projection | null;
    try {
      projection = project(row);
    } catch {
      return "malformed";
    }
    if (!projection) return "source-policy";
    const { published, actor, targets, previewOnly } = projection;
    if (
      !Number.isFinite(published) ||
      published > row.observed ||
      published > row.verified
    )
      return "clock";
    let ready = Math.max(row.observed, row.verified);
    let media = false;
    if (targets.length) {
      const decision = decisions.map.get(version(row));
      const issue = !decision
        ? "unreviewed"
        : decisions.conflicts.has(version(row))
          ? "review-conflict"
          : decision.assessed < ready ||
              JSON.stringify(decision.targets) !== JSON.stringify(targets)
            ? "review-mismatch"
            : decision.expires <= at
              ? "review-expired"
              : decision.state !== "safe"
                ? decision.state
                : null;
      if (issue) reviewLosses[issue] = (reviewLosses[issue] ?? 0) + 1;
      if (issue && !previewOnly) return issue;
      if (issue) bySource[row.source].withheldPreviews += 1;
      else if (decision) {
        media = true;
        if (!previewOnly) ready = Math.max(ready, decision.assessed);
      }
    }
    actors.add(
      JSON.stringify([
        ["video", "community"].includes(row.source) ? "asm" : row.source,
        actor,
      ])
    );
    stories.add(projection.story ?? identity(row));
    ages.push(ready - published);
    return { media };
  }
  for (const [id, row] of current.map) {
    const expected = check(row);
    if (typeof expected === "string") {
      losses[expected] = (losses[expected] ?? 0) + 1;
      continue;
    }
    const stats = bySource[row.source];
    stats.expected += 1;
    const group = groups.get(id) ?? [];
    groups.delete(id);
    let found = false;
    for (const record of group) {
      const stored = bySource[record.source];
      if (version(record) !== version(row)) stored.stale += 1;
      else if (record.media && !expected.media) stored.unsafeMedia += 1;
      else if (!record.media && expected.media) stored.stale += 1;
      else if (found) stored.duplicates += 1;
      else {
        found = true;
        stats.matched += 1;
      }
    }
    if (!found) stats.missing += 1;
  }
  for (const group of groups.values())
    for (const record of group) bySource[record.source].unexpected += 1;
  ages.sort((a, b) => a - b);
  const percentile = (p: number) =>
    ages[Math.ceil(ages.length * p) - 1] ?? null;
  return {
    version: 1,
    bySource,
    losses,
    reviewLosses,
    authoritative: current.map.size,
    eligible: ages.length,
    distinctStories: stories.size,
    distinctActors: actors.size,
    ageAtReadinessMs: { p50: percentile(0.5), p95: percentile(0.95) },
    observedEntries: inventory.length,
    consistent: Object.values(bySource).every(
      (s) =>
        !s.missing &&
        !s.stale &&
        !s.unexpected &&
        !s.duplicates &&
        !s.unsafeMedia
    ),
  };
}
