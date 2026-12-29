import { z } from "zod";

import {
  externalStateSchema,
  externalUriSchema,
  mutationForUri,
} from "./interactions";
import { isPrivateOrReservedHost } from "./public-host";

export const mastodonInventoryKey = "asm:protocols:{mastodon:v1}:inventory";
// Two baseline batches and one independent directory batch of twenty.
export const mastodonOriginLimit = 60;
export const legacyMastodonOriginLimit = 24;

// All coordinator versions clear the source hash on replacement or invalidation.
// Keep overflow there so it cannot outlive its snapshot. Older coordinators only
// scan the first 24 rows for edits and removals, so also verify overflow fences.
export async function readMastodonInventory(
  store: {
    eval: (
      script: string,
      count: number,
      ...keys: string[]
    ) => Promise<unknown>;
  },
  key: string
) {
  const result = await store.eval(
    `
local base=redis.call('GET',KEYS[1])
if not base then return false end
local overflow=redis.call('HGET',KEYS[2],'overflow')
if not overflow then return base end
local extra={}
local entries=cjson.decode(overflow)
local directory=redis.call('HGET',KEYS[2],'directory')
if directory then
 for _,entry in ipairs(cjson.decode(directory)) do table.insert(entries,entry) end
end
for _,entry in ipairs(entries) do
 local id=string.match(entry.id,'(%d+)$')
 if redis.call('GET',KEYS[1]..':revision:'..id)==entry.version and
    redis.call('EXISTS',KEYS[1]..':withdrawn:'..id,KEYS[1]..':restricted:'..entry.actor)==0 then
  table.insert(extra,entry.raw)
 end
end
if #extra==0 then return base end
return string.sub(base,1,-2)..','..table.concat(extra,',')..']'`,
    2,
    key,
    `${key}:clips`
  );
  return typeof result === "string" ? result : null;
}
export const mastodonDiscoveryInstances = [
  "mastodon.social",
  "mastodon.online",
  "fosstodon.org",
  "mastodon.world",
  "sakurajima.moe",
] as const;
// Discovery seeds bound background work. Interactive reads can target any public DNS name.
// Require canonical ASCII (including punycode), with no credentials, ports, IP literals or root dot.
export const mastodonInstance = z
  .string()
  .max(253)
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/u
  )
  .refine(
    (host) =>
      !isPrivateOrReservedHost(host) &&
      !/\.(?:invalid|test|example|onion|arpa)$/u.test(host)
  );
export type MastodonInstance = z.infer<typeof mastodonInstance>;
export function mastodonInventoryFor(instance: MastodonInstance) {
  return instance === "mastodon.social"
    ? mastodonInventoryKey
    : `${mastodonInventoryKey}:${instance}`;
}

export const mastodonLocalId = z.string().regex(/^[0-9]{1,24}$/);
const actorPattern =
  /^https:\/\/(?<host>[a-z0-9.-]+)\/(?:users\/[A-Za-z0-9_]{1,64}|ap\/users\/[0-9]{1,24})$/;
export const mastodonAuthorId = z
  .string()
  .max(128)
  .refine(
    (value) =>
      mastodonInstance.safeParse(actorPattern.exec(value)?.groups?.host).success
  );
export const mastodonPostId = z
  .string()
  .max(164)
  .refine((value) => {
    const [actor, status, extra] = value.split("/statuses/");
    return (
      extra === undefined &&
      mastodonAuthorId.safeParse(actor).success &&
      mastodonLocalId.safeParse(status).success
    );
  });

export const mastodonReading = z
  .object({
    instance: mastodonInstance,
    accountId: mastodonLocalId,
    statusId: mastodonLocalId,
  })
  .strict();

export function mastodonActorForPost(uri: string) {
  return mastodonPostId.safeParse(uri).success
    ? uri.split("/statuses/")[0]
    : undefined;
}

export function externalObjectIdentity(uri: string) {
  if (uri.startsWith("at://") && externalUriSchema.safeParse(uri).success) {
    return { source: "bluesky" as const, actor: uri.split("/")[2], uri };
  }
  const actor = mastodonActorForPost(uri);
  return actor ? { source: "mastodon" as const, actor, uri } : null;
}

const counter = z
  .number()
  .int()
  .nonnegative()
  .max(2 ** 32 - 1);

export const mastodonMutationSchema = mutationForUri(mastodonPostId);
export function mastodonMediaHost(instance: MastodonInstance) {
  if (instance === "fosstodon.org") {
    return "cdn.fosstodon.org";
  }
  if (instance === "mastodon.de") {
    return "media.mastodon.de";
  }
  if (instance === "mastodon.social" || instance === "mastodon.online") {
    return `files.${instance}`;
  }
  return instance;
}
export const mastodonImageSource = z
  .string()
  .max(512)
  .regex(
    /^https:\/\/[a-z0-9.-]+\/accounts\/(?:avatars|headers)\/(?:\d{3}\/){3,8}(?:original|static)\/[A-Za-z0-9_-]+\.(?:png|jpe?g|webp)$/u
  )
  .refine((value) => mastodonInstance.safeParse(value.split("/")[2]).success);
export function mastodonImagePath(actor: string, kind: "avatar" | "banner") {
  return `/api/protocols/mastodon/image?kind=${kind}&actor=${encodeURIComponent(actor)}`;
}
export const mastodonAuthorSchema = z
  .object({
    source: z.literal("mastodon"),
    createdAt: z.iso.datetime({ offset: true }).optional(),
    id: mastodonAuthorId,
    avatarUrl: z.string().max(512).optional(),
    bannerUrl: z.string().max(512).optional(),
    handle: z.string(),
    url: z.string(),
    displayName: z.string().min(1).max(120),
    labels: z.array(z.string()).max(0),
    description: z.string().max(3000).optional(),
    upstreamCounts: z.object({
      followers: counter.optional(),
      following: counter.optional(),
      posts: counter.optional(),
    }),
  })
  .refine(matchesMastodonIdentity);

export function matchesMastodonIdentity(author: {
  id: string;
  handle: string;
  url?: string;
  avatarUrl?: string | null;
  bannerUrl?: string | null;
}) {
  const host = actorPattern.exec(author.id)?.groups?.host;
  const [name = ""] = author.handle.split("@");
  if (
    !/^[A-Za-z0-9_]{1,64}$/.test(name) ||
    (!author.id.includes("/ap/users/") && !author.id.endsWith(`/users/${name}`))
  ) {
    return false;
  }
  return (
    (!author.avatarUrl ||
      author.avatarUrl === mastodonImagePath(author.id, "avatar")) &&
    (!author.bannerUrl ||
      author.bannerUrl === mastodonImagePath(author.id, "banner")) &&
    (author.url === undefined || author.url === `https://${host}/@${name}`) &&
    author.handle === `${name}@${host}`
  );
}

export function externalProvider(id: string) {
  return mastodonAuthorId.safeParse(id).success ||
    mastodonPostId.safeParse(id).success
    ? "mastodon"
    : "bluesky";
}

export function externalProfilePath(actor: string) {
  return `/network/${externalProvider(actor)}/profile?actor=${encodeURIComponent(actor)}`;
}

export function externalDetailPath(uri: string) {
  return `/network/${externalProvider(uri)}?uri=${encodeURIComponent(uri)}`;
}

export const mastodonAttachmentSource = z
  .string()
  .max(512)
  .regex(
    /^https:\/\/[a-z0-9.-]+\/media_attachments\/files\/(?:\d{3}\/){3,8}original\/[A-Za-z0-9_-]+\.(?:png|jpe?g|webp|mp4)$/u
  )
  .refine((value) => mastodonInstance.safeParse(value.split("/")[2]).success);
// The origin must own the media name. Existing pins take precedence.
// The coordinator also binds newly observed hosts to the preview and ID.
export function mastodonAttachmentAllowed(origin: string, source: string) {
  if (
    !mastodonInstance.safeParse(origin).success ||
    !mastodonAttachmentSource.safeParse(source).success
  ) {
    return false;
  }
  const pinned = mastodonMediaHost(origin);
  const host = new URL(source).hostname;
  if (host === pinned) {
    return true;
  }
  return (
    pinned === origin &&
    host.endsWith(`.${origin}`) &&
    host.split(".").length === origin.split(".").length + 1
  );
}

export function mastodonAttachmentPath(
  uri: string,
  revision: string,
  index: number
) {
  return `/api/protocols/mastodon/attachment?uri=${encodeURIComponent(uri)}&revision=${encodeURIComponent(revision)}&index=${index}`;
}
// Published media always refers to the owning status and its exact revision.

export const mastodonLink = z
  .string()
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        !url.port &&
        url.hostname.includes(".") &&
        !isPrivateOrReservedHost(url.hostname.replace(/\.$/u, "")) &&
        url.href === value
      );
    } catch {
      return false;
    }
  });
const mastodonText = z
  .object({
    text: z.string().max(3000),
    links: z
      .array(
        z.strictObject({
          start: z.number().int().nonnegative(),
          end: z.number().int().positive(),
          href: mastodonLink,
        })
      )
      .max(16)
      .optional(),
  })
  .refine(
    ({ text, links }) =>
      links?.every(
        ({ start, end }, index) =>
          start >= (links[index - 1]?.end ?? 0) &&
          start < end &&
          end <= text.length
      ) ?? true
  );
export const mastodonPostSchema = z
  .object({
    source: z.literal("mastodon"),
    id: mastodonPostId,
    quotedUri: mastodonPostId.optional(),
    unavailableQuote: z.literal(true).optional(),
    warning: z
      .strictObject({ sensitive: z.boolean(), hasText: z.boolean() })
      .optional(),
    boostedBy: z
      .strictObject({
        id: mastodonAuthorId,
        handle: z.string().max(128),
        statusId: mastodonLocalId,
        createdAt: z.iso.datetime({ offset: true }),
      })
      .refine(matchesMastodonIdentity)
      .optional(),
    asm: externalStateSchema.optional(),
    visibility: z.literal("public").default("public"),
    reading: mastodonReading.optional(),
    capabilities: z
      .object({
        upstreamWrite: z.literal(false),
        localDiscussion: z.literal(true),
        localBookmark: z.literal(true),
      })
      .optional(),
    url: z.string(),
    author: mastodonAuthorSchema,
    text: z.string().max(3000),
    segments: z.array(mastodonText).length(1),
    createdAt: z.iso.datetime({ offset: true }),
    indexedAt: z.iso.datetime({ offset: true }),
    countersObservedAt: z.number().int().positive(),
    revision: z.iso.datetime({ offset: true }),
    languages: z.array(z.string().max(16)).max(1),
    tags: z.array(z.string().max(80)).max(8),
    media: z
      .array(
        z.strictObject({
          type: z.enum(["image", "video"]),
          url: z.string().max(512),
          alt: z.string().max(2000),
          width: z.number().int().positive().max(16_000),
          height: z.number().int().positive().max(16_000),
        })
      )
      .max(4),
    aiGenerated: z.literal(true).optional(),
    labels: z.array(z.string()).max(0),
    upstreamCounts: z.object({
      likes: counter,
      reposts: counter,
      replies: counter,
      quotes: counter,
    }),
    networkRecommendationToken: z.string().max(8000).optional(),
  })
  .refine((post) => {
    const origin = actorPattern.exec(post.author.id)?.groups?.host;

    const id = post.id.split("/").at(-1);
    return (
      (post.reading
        ? post.reading.instance !== origin ||
          (post.reading.statusId === id &&
            (!post.author.id.includes("/ap/users/") ||
              post.author.id.endsWith(`/${post.reading.accountId}`)))
        : origin === "mastodon.social") &&
      Date.parse(post.revision) >= Date.parse(post.createdAt) &&
      Date.parse(post.revision) <= Date.parse(post.indexedAt) + 5000 &&
      post.id === `${post.author.id}/statuses/${id}` &&
      (!post.quotedUri ||
        (post.quotedUri !== post.id && !post.unavailableQuote)) &&
      (!post.warning ||
        (post.media.length === 0 &&
          !post.quotedUri &&
          !post.tags.length &&
          !post.segments[0]?.links)) &&
      post.url === `${post.author.url}/${id}` &&
      (post.text.length > 0 || post.media.length > 0) &&
      post.media.every(
        (image, index) =>
          (image.type !== "video" || post.media.length === 1) &&
          image.url === mastodonAttachmentPath(post.id, post.revision, index)
      ) &&
      post.segments[0]?.text === post.text
    );
  });

export const mastodonBatchIds = z
  .array(mastodonLocalId)
  .min(1)
  .max(20)
  .refine((ids) => new Set(ids).size === ids.length);
export const mastodonResourceQuery = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("search"),
    instance: mastodonInstance,
    scope: z.enum(["tag", "instance", "account", "profile"]),
    term: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[\p{L}\p{N}\p{M}_ .-]+$/u),
  }),
  z.strictObject({
    kind: z.literal("batch"),
    instance: mastodonInstance,
    ids: z
      .string()
      .max(499)
      .refine((value) => mastodonBatchIds.safeParse(value.split(",")).success),
  }),
  z.strictObject({
    kind: z.literal("status"),
    uri: mastodonPostId,
    media: z.literal("1").optional(),
  }),
  z.strictObject({ kind: z.literal("reveal"), uri: mastodonPostId }),
  z.strictObject({ kind: z.literal("thread"), uri: mastodonPostId }),
  z.strictObject({
    kind: z.literal("profile"),
    actor: mastodonAuthorId,
    media: z.literal("1").optional(),
  }),
  z.strictObject({
    kind: z.literal("feed"),
    actor: mastodonAuthorId,
    tab: z.enum(["posts", "replies", "media"]),
    boosts: z.literal("1").optional(),
    cursor: mastodonLocalId.optional(),
  }),
]);
export type MastodonResourceQuery = z.infer<typeof mastodonResourceQuery>;
export const mastodonResourceSchema = z.object({
  profiles: z.array(mastodonAuthorSchema).max(6).optional(),
  author: mastodonAuthorSchema.optional(),
  images: z
    .object({
      avatar: mastodonImageSource.optional(),
      banner: mastodonImageSource.optional(),
    })
    .optional(),
  post: mastodonPostSchema.nullable().optional(),
  revealedText: z.string().min(1).max(3000).optional(),
  attachments: z.array(mastodonAttachmentSource).max(4).optional(),
  items: z
    .array(
      mastodonPostSchema.safeExtend({ replyTo: mastodonPostId.optional() })
    )
    .max(80),
  cursor: mastodonLocalId.nullable().optional(),
  partial: z.boolean().optional(),
});

// During rolling upgrades, an unfamiliar reply must not take down a known root.
// Descendants of omitted rows are also excluded at the viewer safety boundary.
export const mastodonThreadSchema = mastodonResourceSchema
  .extend({
    items: z
      .array(
        mastodonResourceSchema.shape.items.element.optional().catch(undefined)
      )
      .max(80),
  })
  .transform((resource) => ({
    ...resource,
    partial: resource.partial || resource.items.includes(undefined),
    items: resource.items.filter((item) => item !== undefined),
  }));

// Upstream actions are separate from ASM bookmarks, amplification and comments.
export const mastodonWriteSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("inspect"), uri: mastodonPostId }),
  z.strictObject({
    action: z.enum(["favourite", "boost"]),
    uri: mastodonPostId,
    active: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("reply"),
    uri: mastodonPostId,
    text: z.string().trim().min(1).max(500),
    requestId: z.uuid(),
  }),
  z.strictObject({
    action: z.literal("follow"),
    actor: mastodonAuthorId,
    active: z.boolean(),
  }),
]);
export type MastodonWrite = z.infer<typeof mastodonWriteSchema>;
export const mastodonWriteResult = z.object({
  favourited: z.boolean().optional(),
  boosted: z.boolean().optional(),
  following: z.boolean().optional(),
  replied: z.boolean().optional(),
});
export type MastodonActionState = z.infer<typeof mastodonWriteResult>;
export function mastodonActionOptions(
  uri: string,
  actor: string,
  state: MastodonActionState
) {
  return [
    {
      label: state.favourited ? "Undo favourite" : "Favourite",
      input: { action: "favourite", uri, active: !state.favourited },
    },
    {
      label: state.boosted ? "Undo boost" : "Boost",
      input: { action: "boost", uri, active: !state.boosted },
    },
    {
      label: state.following ? "Unfollow author" : "Follow author",
      input: { action: "follow", actor, active: !state.following },
    },
  ] satisfies { label: string; input: MastodonWrite }[];
}

// The directory can fill spare inventory space without enlarging cursor snapshots.
export const mastodonPeerKey = "asm:protocols:{mastodon:v1}:discovery-peers";
export const mastodonPeerLimit = 3;
export const mastodonSubjectKey = `${mastodonPeerKey}:subjects`;
export const mastodonSubjectLimit = 8;
export function readMastodonPeers(raw: string | null): string[] {
  return readPeerList(raw, mastodonPeerLimit);
}
export function readMastodonSubjectPeers(raw: string | null): string[] {
  return readPeerList(raw, mastodonSubjectLimit);
}
function readPeerList(raw: string | null, limit: number): string[] {
  if (!raw || raw.length > Math.max(1024, limit * 260)) {
    return [];
  }
  try {
    const peers = z.array(mastodonInstance).max(limit).parse(JSON.parse(raw));
    return [...new Set(peers)].filter(
      (host) => !mastodonDiscoveryInstances.some((seed) => seed === host)
    );
  } catch {
    return [];
  }
}
