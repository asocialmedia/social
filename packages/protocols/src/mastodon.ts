import { z } from "zod";

export const mastodonInventoryKey = "asm:protocols:{mastodon:v1}:inventory";
export const mastodonAuthorId = z
  .string()
  .regex(/^https:\/\/mastodon\.social\/users\/[A-Za-z0-9_]{1,64}$/);
export const mastodonPostId = z
  .string()
  .regex(
    /^https:\/\/mastodon\.social\/users\/[A-Za-z0-9_]{1,64}\/statuses\/[0-9]{1,24}$/
  );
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
    const name = post.author.id.split("/").at(-1);
    const id = post.id.split("/").at(-1);
    return (
      post.id === `${post.author.id}/statuses/${id}` &&
      post.author.url === `https://mastodon.social/@${name}` &&
      post.author.handle === `${name}@mastodon.social` &&
      post.url === `${post.author.url}/${id}` &&
      post.segments[0]?.text === post.text
    );
  });
