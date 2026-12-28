import {
  decodePeopleCursor,
  encodePeopleCursor,
  interleavePeople,
} from "@asm/protocols/discovery";
import type {
  ExplorePeopleCursor,
  ExplorePeopleResponse,
  ExplorePeopleSourceFilter,
  ExplorePerson,
  ExplorePersonSource,
} from "@asm/protocols/discovery";

export interface AsmPageResult {
  done: boolean;
  items: ExplorePerson[];
  nextCursor: ExplorePeopleCursor["asm"];
}

export interface ExternalPageResult {
  done: boolean;
  items: ExplorePerson[];
  nextOffset: number;
  unavailable: boolean;
  pending?: boolean;
}

interface PeoplePageOptions {
  cursor: string | null;
  federated?: boolean;
  followingOnly: boolean;
  includeNewJoins: boolean;
  limit: number;
  newOnly: boolean;
  source: ExplorePeopleSourceFilter;
}

interface PeoplePageReaders {
  asm: (
    limit: number,
    cursor: ExplorePeopleCursor["asm"]
  ) => Promise<AsmPageResult>;
  bluesky: (limit: number, offset: number) => Promise<ExternalPageResult>;
  mastodon?: (limit: number, offset: number) => Promise<ExternalPageResult>;
  newJoins: () => Promise<{ items: ExplorePerson[]; total: number }>;
}

const BLUESKY_HYDRATE_LIMIT = 12;

export async function readPeoplePage(
  options: PeoplePageOptions,
  readers: PeoplePageReaders
) {
  const cursor = decodePeopleCursor(options.cursor);
  const selected = (source: ExplorePersonSource) =>
    options.source === "all" || options.source === source;
  const readAsm = selected("asm") && !cursor?.asmDone;
  const readBluesky = selected("bluesky") && !cursor?.bskyDone;
  const readMastodon = Boolean(
    options.federated && selected("mastodon") && !cursor?.mastodonDone
  );
  const offset = cursor?.bskyOffset ?? 0;
  const mastodonOffset = cursor?.mastodonOffset ?? 0;
  const sourceCount =
    Number(readAsm) + Number(readBluesky) + Number(readMastodon);
  const asmLimit =
    readAsm && sourceCount > 1
      ? Math.min(
          Math.ceil(options.limit / 2),
          Math.max(1, options.limit - sourceCount + 1)
        )
      : options.limit;
  const externalLimit = readAsm
    ? Math.max(1, options.limit - asmLimit)
    : options.limit;
  const mastodonLimit = readBluesky
    ? Math.max(1, Math.floor(externalLimit / 3))
    : externalLimit;
  const blueskyLimit = Math.min(
    readMastodon ? Math.max(1, externalLimit - mastodonLimit) : externalLimit,
    options.followingOnly ? BLUESKY_HYDRATE_LIMIT : options.limit
  );
  const [asmRead, blueskyRead, mastodonRead, railRead] =
    await Promise.allSettled([
      readAsm ? readers.asm(asmLimit, cursor?.asm) : null,
      readBluesky ? readers.bluesky(blueskyLimit, offset) : null,
      readMastodon ? readers.mastodon?.(mastodonLimit, mastodonOffset) : null,
      options.includeNewJoins ? readers.newJoins() : null,
    ]);
  const mastodon =
    mastodonRead.status === "fulfilled" ? mastodonRead.value : null;
  const asm = asmRead.status === "fulfilled" ? asmRead.value : null;
  const bluesky = blueskyRead.status === "fulfilled" ? blueskyRead.value : null;
  const rail = railRead.status === "fulfilled" ? railRead.value : null;

  const unavailableSources: ExplorePersonSource[] = [];
  if (readAsm && !asm) {
    unavailableSources.push("asm");
  }
  if (readBluesky && (!bluesky || bluesky.unavailable)) {
    unavailableSources.push("bluesky");
  }

  if (readMastodon && (!mastodon || mastodon.unavailable)) {
    unavailableSources.push("mastodon");
  }
  const items = interleavePeople(
    asm?.items ?? [],
    bluesky?.items ?? [],
    options.limit,
    mastodon?.items
  );
  // A tiny page may have fewer slots than providers. Retry any unconsumed row.
  const deferBluesky = Boolean(
    bluesky?.items.length && !items.some((row) => row.source === "bluesky")
  );
  const deferMastodon = Boolean(
    mastodon?.items.length && !items.some((row) => row.source === "mastodon")
  );
  const asmDone = !asm || asm.done;
  const bskyDone = !bluesky || (bluesky.done && !deferBluesky);
  const mastodonDone = !mastodon || (mastodon.done && !deferMastodon);
  const nextCursor =
    asmDone && bskyDone && mastodonDone
      ? null
      : encodePeopleCursor({
          ...(asmDone ? { asmDone: true } : { asm: asm.nextCursor }),
          ...(bskyDone
            ? { bskyDone: true }
            : { bskyOffset: deferBluesky ? offset : bluesky.nextOffset }),
          ...(options.federated &&
            (mastodonDone
              ? { mastodonDone: true }
              : {
                  mastodonOffset: deferMastodon
                    ? mastodonOffset
                    : mastodon.nextOffset,
                })),
        });

  if (options.newOnly) {
    items.sort((left, right) => {
      const leftMs = left.joinedAt ? Date.parse(left.joinedAt) : 0;
      const rightMs = right.joinedAt ? Date.parse(right.joinedAt) : 0;
      return (
        rightMs - leftMs ||
        left.source.localeCompare(right.source) ||
        left.id.localeCompare(right.id)
      );
    });
  }

  const response: ExplorePeopleResponse = {
    items,
    ...(!cursor && mastodon?.pending ? { mastodonPending: true as const } : {}),
    ...(rail ? { newJoins: rail.items, newJoinsTotal: rail.total } : {}),
    ...(railRead.status === "rejected" ? { newJoinsUnavailable: true } : {}),
    nextCursor,
    partial: unavailableSources.length > 0,
    unavailableSources,
  };
  const allFailed =
    nextCursor === null &&
    items.length === 0 &&
    unavailableSources.length > 0 &&
    unavailableSources.length === sourceCount;
  return { response, status: allFailed ? 503 : 200 };
}
