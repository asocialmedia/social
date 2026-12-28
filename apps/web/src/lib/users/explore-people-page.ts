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

export interface BlueskyPageResult {
  done: boolean;
  items: ExplorePerson[];
  nextOffset: number;
  nextPage?: ExplorePeopleCursor["bskyPage"];
  unavailable: boolean;
}

interface PeoplePageOptions {
  cursor: string | null;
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
  bluesky: (
    limit: number,
    offset: number,
    page?: ExplorePeopleCursor["bskyPage"]
  ) => Promise<BlueskyPageResult>;
  newJoins: () => Promise<{ items: ExplorePerson[]; total: number }>;
}

const BLUESKY_HYDRATE_LIMIT = 12;

export async function readPeoplePage(
  options: PeoplePageOptions,
  readers: PeoplePageReaders
) {
  const cursor = decodePeopleCursor(options.cursor);
  const readAsm = options.source !== "bluesky" && !cursor?.asmDone;
  const readBluesky = options.source !== "asm" && !cursor?.bskyDone;
  const offset = cursor?.bskyOffset ?? 0;

  // Bound each scan before filtering so its cursor never skips a visible row.
  const mixed = readAsm && readBluesky;
  const asmLimit = mixed ? Math.ceil(options.limit / 2) : options.limit;
  const blueskyLimit = Math.min(
    mixed ? Math.max(1, options.limit - asmLimit) : options.limit,
    options.followingOnly ? BLUESKY_HYDRATE_LIMIT : options.limit
  );
  const [asmRead, blueskyRead, railRead] = await Promise.allSettled([
    readAsm ? readers.asm(asmLimit, cursor?.asm) : null,
    readBluesky
      ? readers.bluesky(blueskyLimit, offset, cursor?.bskyPage)
      : null,
    options.includeNewJoins ? readers.newJoins() : null,
  ]);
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

  const items = interleavePeople(
    asm?.items ?? [],
    bluesky?.items ?? [],
    options.limit
  );
  // With a one-person limit both reads can succeed but only the first row fits.
  const deferBluesky =
    options.limit === 1 &&
    asm?.items.length === 1 &&
    bluesky?.items.length === 1;
  const asmDone = !readAsm || asm?.done;
  const bskyDone = !readBluesky || (bluesky?.done && !deferBluesky);
  const keepBluesky = deferBluesky || !bluesky;
  const noProgress = !asm && !bluesky;

  const nextCursor =
    noProgress || (asmDone && bskyDone)
      ? null
      : encodePeopleCursor({
          ...(asmDone
            ? { asmDone: true }
            : { asm: asm?.nextCursor ?? cursor?.asm }),
          ...(bskyDone
            ? { bskyDone: true }
            : {
                bskyOffset: keepBluesky ? offset : bluesky.nextOffset,
                bskyPage: keepBluesky ? cursor?.bskyPage : bluesky.nextPage,
              }),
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
    unavailableSources.length === Number(readAsm) + Number(readBluesky);
  return { response, status: allFailed ? 503 : 200 };
}
