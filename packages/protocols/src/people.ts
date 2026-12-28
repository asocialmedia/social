import { z } from "zod";

import {
  externalProfilePath,
  matchesMastodonIdentity,
  mastodonAuthorId,
} from "./mastodon";

export const NEW_JOINER_DAYS = 7;
export const NEW_JOINER_MS = NEW_JOINER_DAYS * 24 * 60 * 60 * 1000;
export const MAX_EXPLORE_PEOPLE_LIMIT = 40;
export const DEFAULT_EXPLORE_PEOPLE_LIMIT = 24;
export const MAX_PEOPLE_CURSOR_LENGTH = 8192;
export const MAX_PEOPLE_QUERY_LENGTH = 80;

export const explorePersonSourceSchema = z.enum(["asm", "bluesky", "mastodon"]);
export type ExplorePersonSource = z.infer<typeof explorePersonSourceSchema>;

export const explorePeopleSourceFilterSchema = z.enum([
  "all",
  "asm",
  "bluesky",
  "mastodon",
]);
export type ExplorePeopleSourceFilter = z.infer<
  typeof explorePeopleSourceFilterSchema
>;

export const explorePersonCommunityRoleSchema = z.object({
  community: z.object({
    accentColor: z.string(),
    avatarUrl: z.string().nullable(),
    name: z.string(),
    slug: z.string(),
  }),
  role: z.enum(["MEMBER", "MODERATOR", "OWNER", "PARTICIPANT"]),
});

export const explorePersonSchema = z
  .object({
    aura: z.number().finite().optional(),
    avatarUrl: z.string().nullable(),
    badge: z.string().nullable().optional(),
    badges: z.array(z.string()).optional(),
    bannerUrl: z.string().nullable(),
    bio: z.string().nullable(),
    communityMemberships: z.array(explorePersonCommunityRoleSchema).optional(),
    displayName: z.string(),
    followers: z.number().int().min(0),
    following: z.boolean(),
    handle: z.string(),
    href: z.string(),
    id: z.string(),
    isNew: z.boolean(),
    joinedAt: z.string().nullable(),
    posts: z.number().int().min(0).optional(),
    reason: z.string().nullable().optional(),
    source: explorePersonSourceSchema,
  })
  .refine((person) => {
    if (person.source !== "mastodon") {
      return !mastodonAuthorId.safeParse(person.id).success;
    }
    if (!mastodonAuthorId.safeParse(person.id).success) {
      return false;
    }
    return (
      person.href === externalProfilePath(person.id) &&
      matchesMastodonIdentity(person)
    );
  });
export type ExplorePerson = z.infer<typeof explorePersonSchema>;

export const explorePeopleResponseSchema = z.object({
  items: z.array(explorePersonSchema),
  newJoins: z.array(explorePersonSchema).optional(),
  newJoinsUnavailable: z.boolean().optional(),
  mastodonPending: z.literal(true).optional(),
  newJoinsTotal: z.number().int().min(0).optional(),
  nextCursor: z.string().nullable(),
  partial: z.boolean(),
  unavailableSources: z.array(explorePersonSourceSchema),
});
export type ExplorePeopleResponse = z.infer<typeof explorePeopleResponseSchema>;

export const explorePeopleCursorSchema = z.object({
  asm: z
    .object({
      aura: z.number().int().optional(),
      createdAt: z.string().optional(),
      id: z.string().min(1).max(128),
    })
    .optional(),
  asmDone: z.boolean().optional(),
  mastodonDone: z.boolean().optional(),
  mastodonOffset: z.number().int().min(0).max(500).optional(),
  bskyDone: z.boolean().optional(),
  bskyPage: z
    .object({
      cursor: z.string().min(1).max(4096).optional(),
      seen: z.array(z.string().max(16)).max(64).optional(),
      suggestionsDone: z.boolean().optional(),
    })
    .optional(),
  bskyOffset: z.number().int().min(0).max(500).optional(),
});
export type ExplorePeopleCursor = z.infer<typeof explorePeopleCursorSchema>;

export function isNewJoinerDate(
  joinedAt: string | Date | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!joinedAt) {
    return false;
  }
  const timestamp =
    joinedAt instanceof Date ? joinedAt.getTime() : Date.parse(joinedAt);
  if (!Number.isFinite(timestamp)) {
    return false;
  }
  const age = nowMs - timestamp;
  return age >= -60_000 && age < NEW_JOINER_MS;
}

export function joinedAgoLabel(
  joinedAt: string | Date | null | undefined,
  nowMs = Date.now()
): string | null {
  if (!joinedAt) {
    return null;
  }
  const timestamp =
    joinedAt instanceof Date ? joinedAt.getTime() : Date.parse(joinedAt);
  if (!Number.isFinite(timestamp)) {
    return null;
  }
  const diffMs = Math.max(0, nowMs - timestamp);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) {
    return "just now";
  }
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  if (days < 30) {
    return `${days}d ago`;
  }
  const months = Math.floor(days / 30);
  if (months < 12) {
    return `${months}mo ago`;
  }
  const years = Math.floor(months / 12);
  return `${years}y ago`;
}

export function encodePeopleCursor(cursor: ExplorePeopleCursor): string {
  const json = JSON.stringify(cursor);
  // Use btoa/atob so this helper works in both Node/Bun and React Native Hermes.
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/[=]+$/, "");
}

export function decodePeopleCursor(
  raw: string | null | undefined
): ExplorePeopleCursor | null {
  if (!raw || raw.length > MAX_PEOPLE_CURSOR_LENGTH) {
    return null;
  }
  try {
    const padded = raw.replaceAll("-", "+").replaceAll("_", "/");
    const padding = padded.length % 4;
    const normalized =
      padding === 0 ? padded : padded + "=".repeat(4 - padding);
    const binary = atob(normalized);
    const bytes = Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0);
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    const result = explorePeopleCursorSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export function personKey(
  person: Pick<ExplorePerson, "id" | "source">
): string {
  return `${person.source}:${person.id}`;
}

export function updatePeopleFollow(
  people: ExplorePerson[],
  key: string,
  state: { followers: number; isFollowing: boolean }
): ExplorePerson[] {
  const index = people.findIndex((person) => personKey(person) === key);
  const person = people[index];
  if (!person) {
    return people;
  }
  const updated = [...people];
  updated[index] = {
    ...person,
    followers: state.followers,
    following: state.isFollowing,
  };
  return updated;
}

// Preserve the per-source order and deduplicate by canonical identity.
export function interleavePeople(
  asmItems: readonly ExplorePerson[],
  blueskyItems: readonly ExplorePerson[],
  limit?: number,
  mastodonItems: readonly ExplorePerson[] = []
): ExplorePerson[] {
  const result: ExplorePerson[] = [];
  const seen = new Set<string>();
  const maxLen = Math.max(
    asmItems.length,
    blueskyItems.length,
    mastodonItems.length
  );
  for (let index = 0; index < maxLen; index += 1) {
    for (const candidate of [
      asmItems[index],
      blueskyItems[index],
      mastodonItems[index],
    ]) {
      if (!candidate) {
        continue;
      }
      const key = personKey(candidate);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      result.push(candidate);
      if (limit !== undefined && result.length >= limit) {
        return result;
      }
    }
  }
  return result;
}
