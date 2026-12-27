import { z } from "zod";

import { externalStateSchema, externalUriSchema } from "./interactions";

export const mastodonInventoryKey = "asm:protocols:{mastodon:v1}:inventory";
export const mastodonInstance = z.enum([
  "mastodon.social",
  "mastodon.online",
  "fosstodon.org",
]);
export type MastodonInstance = z.infer<typeof mastodonInstance>;
export function mastodonInventoryFor(instance: MastodonInstance) {
  return instance === "mastodon.social"
    ? mastodonInventoryKey
    : `${mastodonInventoryKey}:${instance}`;
}

export const mastodonLocalId = z.string().regex(/^[0-9]{1,24}$/);
const actorPattern = /^https:\/\/(?<host>[a-z.]+)\/users\/[A-Za-z0-9_]{1,64}$/;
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

// Keep public text separate from AT records. Never accept embedded markup, media,
// client-supplied interest overrides or a link to a different host or identity.
export const mastodonPostSchema = z
  .object({
    source: z.literal("mastodon"),
    id: mastodonPostId,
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
    author: z.object({
      source: z.literal("mastodon"),
      id: mastodonAuthorId,
      handle: z.string(),
      url: z.string(),
      displayName: z.string().min(1).max(120),
      labels: z.array(z.string()).max(0),
      upstreamCounts: z.object({}),
    }),
    text: z.string().min(1).max(3000),
    segments: z.array(z.object({ text: z.string() })).length(1),
    createdAt: z.iso.datetime({ offset: true }),
    indexedAt: z.iso.datetime({ offset: true }),
    countersObservedAt: z.number().int().positive(),
    revision: z.iso.datetime({ offset: true }),
    languages: z.array(z.string().max(16)).max(1),
    tags: z.array(z.string().max(80)).max(8),
    media: z.array(z.never()).max(0),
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
    const name = post.author.id.split("/").at(-1);
    const id = post.id.split("/").at(-1);
    return (
      (post.reading
        ? post.reading.instance !== origin || post.reading.statusId === id
        : origin === "mastodon.social") &&
      Date.parse(post.revision) >= Date.parse(post.createdAt) &&
      Date.parse(post.revision) <= Date.parse(post.indexedAt) + 5000 &&
      post.id === `${post.author.id}/statuses/${id}` &&
      post.author.url === `https://${origin}/@${name}` &&
      post.author.handle === `${name}@${origin}` &&
      post.url === `${post.author.url}/${id}` &&
      post.segments[0]?.text === post.text
    );
  });
