import {
  and,
  externalBlockIds,
  externalFollowAuthors,
  fromPrismaDateTime,
  getUserDataQuery,
  hiddenExternalTargets,
  mapUserData,
  or,
  prisma,
  readNetworkPreferences,
  SYSTEM_MODERATION_USER_ID,
  toPrismaDateTime,
} from "@asm/db";
import type { ExternalAuthor } from "@asm/protocols/contracts";
import {
  abortable,
  defaultNetworkPreferences,
  isNewJoinerDate,
  matchesAvoidedTopic,
  NEW_JOINER_MS,
  externalProfilePath,
} from "@asm/protocols/discovery";
import type {
  ExplorePeopleCursor,
  ExplorePeopleResponse,
  ExplorePeopleSourceFilter,
  ExplorePerson,
} from "@asm/protocols/discovery";

import { readExternalFeedback } from "@/lib/protocols/feedback";
import { eligibleMastodonInventory } from "@/lib/protocols/mastodon-search";
import { readMastodonResource } from "@/lib/protocols/mastodon-service";
import {
  readBlueskyDiscovery,
  readBlueskyProfileResource,
  readBlueskySearch,
} from "@/lib/protocols/service";
import { readDiscoverySuggestions } from "@/lib/recommendations/discovery-suggestions";
import { profileDeclaresExplicitContent } from "@/lib/users/discovery-safety";
import {
  escapeIlikePattern,
  isExplicitBlueskyAuthor,
  mergeBlueskyCandidates,
} from "@/lib/users/explore-people-utils";
import { profilePath } from "@/lib/users/profile-path";

import { readPeoplePage } from "./explore-people-page";
import type { AsmPageResult, ExternalPageResult } from "./explore-people-page";

const ASM_QUERY_TIMEOUT_MS = 5000;
const BLUESKY_READ_TIMEOUT_MS = 4500;
const BLUESKY_HYDRATE_CONCURRENCY = 4;
const RAIL_NEW_JOINS_LIMIT = 5;

export {
  escapeIlikePattern,
  isExplicitBlueskyAuthor,
} from "./explore-people-utils";

function isMediaObjectExplicit(safety: unknown): boolean {
  return (
    typeof safety === "object" &&
    safety !== null &&
    "explicit" in safety &&
    safety.explicit === true
  );
}

async function batchAsmFollowerCounts(
  userIds: readonly string[]
): Promise<Map<string, number>> {
  if (userIds.length === 0) {
    return new Map();
  }
  const rows = await prisma.orm.public.Follows.where((follow) =>
    follow.followingId.in([...userIds])
  )
    .groupBy("followingId")
    .aggregate((aggregate) => ({ count: aggregate.count() }));
  return new Map(rows.map((row) => [row.followingId, row.count]));
}

async function batchExplicitProfileUserIds(
  userIds: readonly string[]
): Promise<Set<string>> {
  if (userIds.length === 0) {
    return new Set();
  }
  const profiles = await prisma.orm.public.Users.where((candidate) =>
    candidate.id.in([...userIds])
  )
    .select("id", "avatarMediaId", "bannerMediaId")
    .all();
  const mediaIds = profiles
    .flatMap((profile) => [profile.avatarMediaId, profile.bannerMediaId])
    .filter((id): id is string => Boolean(id));
  if (mediaIds.length === 0) {
    return new Set();
  }
  const mediaRows = await prisma.orm.public.PostMedia.where((item) =>
    item.id.in(mediaIds)
  )
    .select("id", "safety")
    .all();
  const explicitMediaIds = new Set(
    mediaRows
      .filter((item) => isMediaObjectExplicit(item.safety))
      .map((item) => item.id)
  );
  return new Set(
    profiles
      .filter(
        (profile) =>
          explicitMediaIds.has(profile.avatarMediaId ?? "") ||
          explicitMediaIds.has(profile.bannerMediaId ?? "")
      )
      .map((profile) => profile.id)
  );
}

async function batchExternalFollowState(
  viewerId: string,
  dids: readonly string[]
): Promise<Set<string>> {
  if (!viewerId || dids.length === 0) {
    return new Set();
  }
  const rows = await prisma.orm.public.ExternalFollows.select("authorDid")
    .where((row) => and(row.userId.eq(viewerId), row.authorDid.in([...dids])))
    .all();
  return new Set(rows.map((row) => row.authorDid));
}

function mapAsmUserToExplorePerson(
  raw: ReturnType<typeof mapUserData>,
  followers: number,
  nowMs: number
): ExplorePerson {
  const joinedIso = raw.createdAt.toISOString();
  return {
    aura: raw.aura,
    avatarUrl: raw.avatarUrl ?? null,
    badge: raw.badge ?? null,
    badges: raw.badges ? [...raw.badges] : undefined,
    bannerUrl: raw.bannerUrl ?? null,
    bio: raw.bio ?? null,
    communityMemberships: raw.communityMemberships.map((entry) => ({
      community: {
        accentColor: entry.community.accentColor,
        avatarUrl: entry.community.avatarUrl,
        name: entry.community.name,
        slug: entry.community.slug,
      },
      role: entry.role,
    })),
    displayName: raw.displayName || raw.username,
    followers,
    following: raw.followers.length > 0,
    handle: raw.username,
    href: profilePath(raw.username),
    id: raw.id,
    isNew: isNewJoinerDate(raw.createdAt, nowMs),
    joinedAt: joinedIso,
    source: "asm",
  };
}

function mapExternalAuthorToExplorePerson(
  author: ExternalAuthor,
  following: boolean,
  nowMs: number,
  reason?: string | null
): ExplorePerson {
  const joinedAt = author.createdAt ?? null;
  return {
    avatarUrl: author.avatarUrl ?? null,
    bannerUrl: author.bannerUrl ?? null,
    bio: author.description ?? null,
    displayName: author.displayName || author.handle,
    followers: author.upstreamCounts.followers ?? 0,
    following,
    handle: author.handle,
    href: externalProfilePath(author.id),
    id: author.id,
    isNew: isNewJoinerDate(joinedAt, nowMs),
    joinedAt,
    ...(author.upstreamCounts.posts === undefined
      ? {}
      : { posts: author.upstreamCounts.posts }),
    ...(reason ? { reason } : {}),
    source: author.source,
  };
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = Array.from<R>({ length: items.length });
  const batchSize = Math.max(1, concurrency);
  for (let offset = 0; offset < items.length; offset += batchSize) {
    const chunk = items.slice(offset, offset + batchSize);
    // oxlint-disable-next-line eslint/no-await-in-loop -- bounded batching intentionally waits between chunks.
    const batch = await Promise.all(chunk.map((item) => worker(item)));
    for (let index = 0; index < batch.length; index += 1) {
      results[offset + index] = batch[index];
    }
  }
  return results;
}

async function loadAsmPeoplePage(options: {
  cursor: ExplorePeopleCursor["asm"];
  followingOnly: boolean;
  limit: number;
  newOnly: boolean;
  nowMs: number;
  query: string;
  showExplicit: boolean;
  viewerId: string;
}): Promise<AsmPageResult> {
  const {
    cursor,
    followingOnly,
    limit,
    newOnly,
    nowMs,
    query,
    showExplicit,
    viewerId,
  } = options;
  if (followingOnly && !viewerId) {
    return { done: true, items: [], nextCursor: undefined };
  }
  const cutoff = toPrismaDateTime(new Date(nowMs - NEW_JOINER_MS));
  const pattern = query ? escapeIlikePattern(query) : null;
  const cursorDate =
    newOnly && cursor?.createdAt ? new Date(cursor.createdAt) : null;
  const hasValidDateCursor =
    cursorDate !== null && Number.isFinite(cursorDate.getTime());

  const baseQuery = getUserDataQuery(prisma.orm, viewerId).where((user) =>
    and(
      user.id.neq(SYSTEM_MODERATION_USER_ID),
      ...(viewerId && !followingOnly ? [user.id.neq(viewerId)] : []),
      ...(newOnly ? [user.createdAt.gte(cutoff)] : []),
      ...(followingOnly
        ? [user.followsFollows.some((follow) => follow.followerId.eq(viewerId))]
        : []),
      ...(pattern
        ? [
            or(
              user.username.ilike(pattern),
              user.displayName.ilike(pattern),
              user.displayUsername.ilike(pattern),
              user.bio.ilike(pattern)
            ),
          ]
        : []),
      ...(cursor && newOnly && hasValidDateCursor
        ? [
            or(
              user.createdAt.lt(toPrismaDateTime(cursorDate)),
              and(
                user.createdAt.eq(toPrismaDateTime(cursorDate)),
                user.id.lt(cursor.id)
              )
            ),
          ]
        : []),
      ...(cursor && !newOnly && typeof cursor.aura === "number"
        ? [
            or(
              user.aura.lt(cursor.aura),
              and(user.aura.eq(cursor.aura), user.id.lt(cursor.id))
            ),
          ]
        : [])
    )
  );

  const ordered = newOnly
    ? baseQuery.orderBy([
        (user) => user.createdAt.desc(),
        (user) => user.id.desc(),
      ])
    : baseQuery.orderBy([(user) => user.aura.desc(), (user) => user.id.desc()]);

  const rows = await ordered.limit(limit + 1).all();
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const lastScanned = pageRows.at(-1);

  const mapped = pageRows.map(mapUserData);
  const pageIds = mapped.map((user) => user.id);
  const [followerCounts, explicitIds] = await Promise.all([
    batchAsmFollowerCounts(pageIds),
    showExplicit
      ? Promise.resolve(new Set<string>())
      : batchExplicitProfileUserIds(pageIds),
  ]);

  const items = mapped
    .filter(
      (user) =>
        showExplicit ||
        (!explicitIds.has(user.id) && !profileDeclaresExplicitContent(user))
    )
    .map((user) =>
      mapAsmUserToExplorePerson(user, followerCounts.get(user.id) ?? 0, nowMs)
    );

  let nextCursor: ExplorePeopleCursor["asm"];
  if (hasMore && lastScanned) {
    nextCursor = newOnly
      ? {
          createdAt: fromPrismaDateTime(lastScanned.createdAt).toISOString(),
          id: lastScanned.id,
        }
      : {
          aura: lastScanned.aura,
          id: lastScanned.id,
        };
  }

  return {
    done: !hasMore,
    items,
    nextCursor,
  };
}

async function loadNewJoinsRail(
  viewerId: string,
  showExplicit: boolean,
  nowMs: number
): Promise<{ items: ExplorePerson[]; total: number }> {
  const cutoff = toPrismaDateTime(new Date(nowMs - NEW_JOINER_MS));

  const [rows, totalResult] = await Promise.all([
    getUserDataQuery(prisma.orm, viewerId)
      .where((user) =>
        and(
          user.id.neq(SYSTEM_MODERATION_USER_ID),
          ...(viewerId ? [user.id.neq(viewerId)] : []),
          user.createdAt.gte(cutoff)
        )
      )
      .orderBy([(user) => user.createdAt.desc(), (user) => user.id.desc()])
      .limit(RAIL_NEW_JOINS_LIMIT * 2)
      .all(),
    getUserDataQuery(prisma.orm, viewerId)
      .where((user) =>
        and(
          user.id.neq(SYSTEM_MODERATION_USER_ID),
          ...(viewerId ? [user.id.neq(viewerId)] : []),
          user.createdAt.gte(cutoff)
        )
      )
      .aggregate((aggregate) => ({ count: aggregate.count() })),
  ]);

  const mapped = rows.map(mapUserData);
  const pageIds = mapped.map((user) => user.id);
  const [followerCounts, explicitIds] = await Promise.all([
    batchAsmFollowerCounts(pageIds),
    showExplicit
      ? Promise.resolve(new Set<string>())
      : batchExplicitProfileUserIds(pageIds),
  ]);

  const items = mapped
    .filter(
      (user) =>
        showExplicit ||
        (!explicitIds.has(user.id) && !profileDeclaresExplicitContent(user))
    )
    .slice(0, RAIL_NEW_JOINS_LIMIT)
    .map((user) =>
      mapAsmUserToExplorePerson(user, followerCounts.get(user.id) ?? 0, nowMs)
    );

  return {
    items,
    total: totalResult.count,
  };
}

async function loadBlueskyPeoplePage(options: {
  avoidedTopics: string[];
  followingOnly: boolean;
  limit: number;
  newOnly: boolean;
  nowMs: number;
  offset: number;
  profileId: string;
  query: string;
  requestId: string;
  showExplicit: boolean;
  signal: AbortSignal;
  viewerId: string;
}): Promise<ExternalPageResult> {
  const {
    avoidedTopics,
    followingOnly,
    limit,
    newOnly,
    nowMs,
    offset,
    profileId,
    query,
    requestId,
    showExplicit,
    signal,
    viewerId,
  } = options;

  const matchesProfilePolicy = (author: ExternalAuthor) =>
    !matchesAvoidedTopic(
      `${author.displayName} ${author.description ?? ""}`,
      author.labels,
      avoidedTopics
    ) &&
    (showExplicit || !isExplicitBlueskyAuthor(author));

  if (followingOnly) {
    if (!viewerId) {
      return { done: true, items: [], nextOffset: 0, unavailable: false };
    }
    const lowerQ = query.toLowerCase();
    const [externalFollows, blocked] = await Promise.all([
      externalFollowAuthors(viewerId),
      externalBlockIds(viewerId),
    ]);
    const followedRows = externalFollows.filter(
      (author) =>
        author.status === "active" &&
        !blocked.has(author.did) &&
        (!lowerQ ||
          author.displayName.toLowerCase().includes(lowerQ) ||
          author.handle.toLowerCase().includes(lowerQ))
    );
    const slice = followedRows.slice(offset, offset + limit);
    const nextOffset = offset + slice.length;
    const done = nextOffset >= followedRows.length;
    if (slice.length === 0) {
      return { done: true, items: [], nextOffset, unavailable: false };
    }
    let unavailable = false;
    const hydrated = await mapWithConcurrency(
      slice,
      BLUESKY_HYDRATE_CONCURRENCY,
      async (row) => {
        try {
          const result = await readBlueskyProfileResource(
            "profile",
            new URLSearchParams({ actor: row.did }),
            signal,
            requestId,
            showExplicit
          );
          if ("id" in result) {
            if (!matchesProfilePolicy(result)) {
              return null;
            }
            return mapExternalAuthorToExplorePerson(result, true, nowMs);
          }
        } catch (error) {
          if (
            error instanceof Error &&
            "status" in error &&
            (error.status === 403 || error.status === 404)
          ) {
            return null;
          }
          unavailable = true;
        }
        if (
          newOnly ||
          matchesAvoidedTopic(row.displayName, [], avoidedTopics)
        ) {
          return null;
        }
        return {
          avatarUrl: null,
          bannerUrl: null,
          bio: null,
          displayName: row.displayName || row.handle,
          followers: 0,
          following: true,
          handle: row.handle,
          href: externalProfilePath(row.did),
          id: row.did,
          isNew: false,
          joinedAt: null,
          source: "bluesky" as const,
        };
      }
    );
    const hidden = await hiddenExternalTargets(slice.map((row) => row.did));
    const filtered = hydrated
      .filter((person) => person !== null)
      .filter((person) => !hidden.has(person.id) && (!newOnly || person.isNew));
    return { done, items: filtered, nextOffset, unavailable };
  }

  // Bluesky actor search requires at least 2 characters.
  if (query.length === 1) {
    return { done: true, items: [], nextOffset: 0, unavailable: false };
  }

  const blocked = await externalBlockIds(viewerId || undefined);
  let candidates: { author: ExternalAuthor; reason?: string | null }[] = [];
  let unavailable = false;

  if (query.length >= 2) {
    try {
      const searchResult = await readBlueskySearch(
        query,
        signal,
        requestId,
        "user",
        showExplicit
      );
      if (searchResult.unavailable.includes("profiles")) {
        unavailable = true;
      }
      candidates = searchResult.profiles.map((author) => ({
        author,
        reason: null,
      }));
    } catch {
      return { done: true, items: [], nextOffset: offset, unavailable: true };
    }
  } else {
    const [suggestionsResult, discoveryResult] = await Promise.allSettled([
      readDiscoverySuggestions(viewerId, signal, profileId),
      readBlueskyDiscovery(
        "trending",
        undefined,
        signal,
        requestId,
        undefined,
        [],
        showExplicit,
        "all",
        true
      ),
    ]);
    if (
      suggestionsResult.status === "rejected" &&
      discoveryResult.status === "rejected"
    ) {
      return { done: true, items: [], nextOffset: offset, unavailable: true };
    }
    if (suggestionsResult.status === "fulfilled") {
      if (suggestionsResult.value.partial) {
        unavailable = true;
      }
      for (const account of suggestionsResult.value.accounts) {
        if (account.source !== "bluesky") {
          continue;
        }
        candidates.push({
          author: {
            avatarUrl: account.avatarUrl ?? undefined,
            bannerUrl: account.bannerUrl ?? undefined,
            createdAt: account.createdAt,
            description: account.bio ?? undefined,
            displayName: account.displayName,
            handle: account.handle,
            id: account.id,
            labels: [],
            source: "bluesky",
            upstreamCounts: { followers: account.followers },
            url: `https://bsky.app/profile/${encodeURIComponent(account.id)}`,
          },
          reason: account.reason,
        });
      }
    } else {
      unavailable = true;
    }
    if (discoveryResult.status === "fulfilled") {
      for (const post of discoveryResult.value.items) {
        candidates.push({ author: post.author, reason: null });
      }
    } else {
      unavailable = true;
    }
  }

  const deduped = mergeBlueskyCandidates(candidates);
  const hidden = await hiddenExternalTargets(
    deduped.map(({ author }) => author.id)
  );
  const safe = deduped.filter(
    ({ author }) =>
      !blocked.has(author.id) &&
      !hidden.has(author.id) &&
      matchesProfilePolicy(author) &&
      (!newOnly || isNewJoinerDate(author.createdAt, nowMs))
  );

  const slice = safe.slice(offset, offset + limit);
  const nextOffset = offset + slice.length;
  const done = nextOffset >= safe.length;
  const followedDids = await batchExternalFollowState(
    viewerId,
    slice.map((entry) => entry.author.id)
  );
  const items = slice.map((entry) =>
    mapExternalAuthorToExplorePerson(
      entry.author,
      followedDids.has(entry.author.id),
      nowMs,
      entry.reason
    )
  );

  return { done, items, nextOffset, unavailable };
}

async function loadMastodonPeoplePage(options: {
  avoidedTopics: string[];
  followingOnly: boolean;
  limit: number;
  newOnly: boolean;
  nowMs: number;
  offset: number;
  query: string;
  signal: AbortSignal;
  viewerId: string;
}): Promise<ExternalPageResult> {
  const { viewerId, signal, offset, limit, nowMs } = options;
  const terms = options.query
    .trim()
    .toLowerCase()
    .replace(/^@/u, "")
    .split(/\s+/u);
  const matches = (author: Pick<ExternalAuthor, "handle" | "displayName">) =>
    terms.every((term) =>
      `${author.handle} ${author.displayName}`.toLowerCase().includes(term)
    );
  const eligible = (author: ExternalAuthor) =>
    author.source === "mastodon" &&
    matches(author) &&
    (!options.newOnly || isNewJoinerDate(author.createdAt, nowMs)) &&
    !isExplicitBlueskyAuthor(author) &&
    !matchesAvoidedTopic(
      `${author.displayName} ${author.description ?? ""}`,
      author.labels,
      options.avoidedTopics
    );
  if (options.followingOnly) {
    const [rows, feedback] = await Promise.all([
      externalFollowAuthors(viewerId, "mastodon"),
      readExternalFeedback(viewerId),
    ]);
    const hidden = await hiddenExternalTargets(rows.map((row) => row.did));
    const visible = rows.filter(
      (row) =>
        row.status === "active" &&
        !hidden.has(row.did) &&
        !feedback.has(`author:${row.did}`)
    );
    const slice = visible.slice(offset, offset + Math.min(limit, 6));
    let unavailable = false;
    const items = await mapWithConcurrency(slice, 2, async (row) => {
      try {
        const { author } = await readMastodonResource(
          { kind: "profile", actor: row.did },
          signal
        );
        return author && eligible(author)
          ? mapExternalAuthorToExplorePerson(author, true, nowMs)
          : null;
      } catch {
        unavailable = true;
        return null;
      }
    });
    const nextOffset = offset + slice.length;
    return {
      done: nextOffset >= visible.length,
      nextOffset,
      items: items.filter((item) => item !== null),
      unavailable,
    };
  }

  const inventory = await eligibleMastodonInventory(
    viewerId || undefined,
    signal
  );
  const authors = [
    ...new Map(inventory.map(({ author }) => [author.id, author])).values(),
  ]
    .filter(eligible)
    .toSorted((a, b) => a.id.localeCompare(b.id));
  const slice = authors.slice(offset, offset + limit);
  const followed = await batchExternalFollowState(
    viewerId,
    slice.map((row) => row.id)
  );
  const nextOffset = offset + slice.length;
  return {
    items: slice.map((author) =>
      mapExternalAuthorToExplorePerson(author, followed.has(author.id), nowMs)
    ),
    done: nextOffset >= authors.length,
    pending: inventory.length === 0,
    nextOffset,
    unavailable: false,
  };
}

export interface ReadExplorePeopleOptions {
  federated?: boolean;
  cursor: string | null;
  followingOnly: boolean;
  includeNewJoins: boolean;
  limit: number;
  newOnly: boolean;
  query: string;
  requestId: string;
  signal: AbortSignal;
  source: ExplorePeopleSourceFilter;
  viewerId: string;
}

export interface ReadExplorePeopleResult {
  response: ExplorePeopleResponse;
  status: number;
}

export async function readExplorePeople(
  options: ReadExplorePeopleOptions
): Promise<ReadExplorePeopleResult> {
  const nowMs = Date.now();
  const settings = options.viewerId
    ? await readNetworkPreferences(options.viewerId)
    : null;
  const preferences = settings?.preferences ?? defaultNetworkPreferences();
  const showExplicit = Boolean(preferences.showExplicitContent);
  const avoidedTopics = preferences.avoidedTopics ?? [];

  const dbSignal = AbortSignal.any([
    options.signal,
    AbortSignal.timeout(ASM_QUERY_TIMEOUT_MS),
  ]);
  const blueskySignal = AbortSignal.any([
    options.signal,
    AbortSignal.timeout(BLUESKY_READ_TIMEOUT_MS),
  ]);
  const common = {
    followingOnly: options.followingOnly,
    newOnly: options.newOnly,
    nowMs,
    query: options.query,
    showExplicit,
    viewerId: options.viewerId,
  };
  return readPeoplePage(options, {
    asm: (limit, cursor) =>
      abortable(loadAsmPeoplePage({ ...common, cursor, limit }), dbSignal),
    bluesky: (limit, offset) =>
      abortable(
        loadBlueskyPeoplePage({
          ...common,
          avoidedTopics,
          limit,
          offset,
          profileId: preferences.activeProfileId,
          requestId: options.requestId,
          signal: blueskySignal,
        }),
        blueskySignal
      ),
    mastodon: (limit, offset) =>
      abortable(
        loadMastodonPeoplePage({
          ...common,
          avoidedTopics,
          limit,
          offset,
          signal: dbSignal,
        }),
        dbSignal
      ),
    newJoins: () =>
      abortable(
        loadNewJoinsRail(options.viewerId, showExplicit, nowMs),
        dbSignal
      ),
  });
}
