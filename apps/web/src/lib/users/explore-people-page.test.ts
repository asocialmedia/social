import { describe, expect, test } from "bun:test";

import {
  decodePeopleCursor,
  explorePeopleResponseSchema,
  personKey,
} from "@asm/protocols/discovery";
import type { ExplorePerson } from "@asm/protocols/discovery";

import { readPeoplePage } from "./explore-people-page";

const options = {
  cursor: null,
  followingOnly: false,
  includeNewJoins: false,
  limit: 24,
  newOnly: false,
  source: "all",
} as const;

function makePeople(
  source: ExplorePerson["source"],
  count: number
): ExplorePerson[] {
  return Array.from({ length: count }, (_, index) => ({
    avatarUrl: null,
    bannerUrl: null,
    bio: null,
    displayName: String(index),
    followers: 0,
    following: false,
    handle: String(index),
    href: "/profile",
    id: String(index),
    isNew: false,
    joinedAt: null,
    source,
  }));
}

function makeReaders(
  asm: ExplorePerson[],
  bluesky: ExplorePerson[]
): Parameters<typeof readPeoplePage>[1] {
  return {
    asm(limit, cursor) {
      const start = cursor ? Number(cursor.id) + 1 : 0;
      const items = asm.slice(start, start + limit);
      const done = start + limit >= asm.length;
      return Promise.resolve({
        done,
        items,
        nextCursor: done
          ? undefined
          : { aura: 0, id: String(start + limit - 1) },
      });
    },
    bluesky(limit, offset) {
      const items = bluesky.slice(offset, offset + limit);
      const nextOffset = offset + items.length;
      return Promise.resolve({
        done: nextOffset >= bluesky.length,
        items,
        nextOffset,
        unavailable: false,
      });
    },
    newJoins: () => Promise.resolve({ items: [], total: 0 }),
  };
}

const failRead = () => Promise.reject(new Error("read unavailable"));

describe("People directory pagination", () => {
  test.each([1, 3, 23, 24, 40])(
    "returns every account exactly once at limit %i",
    async (limit) => {
      const asm = makePeople("asm", 35);
      const bluesky = makePeople("bluesky", 29);
      const readers = makeReaders(asm, bluesky);
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        // oxlint-disable-next-line eslint/no-await-in-loop -- the next request needs the cursor from this response.
        const page = await readPeoplePage(
          { ...options, cursor, limit },
          readers
        );
        expect(page.status).toBe(200);
        expect(page.response.items.length).toBeLessThanOrEqual(limit);
        seen.push(...page.response.items.map(personKey));
        expect(seen.length).toBeLessThanOrEqual(asm.length + bluesky.length);
        cursor = page.response.nextCursor;
      } while (cursor);
      expect(seen.toSorted()).toEqual(
        [...asm, ...bluesky].map(personKey).toSorted()
      );
    }
  );

  test("a fully filtered ASM page still reaches later matches", async () => {
    const readers = makeReaders(makePeople("asm", 25), []);
    const first = await readPeoplePage(options, {
      ...readers,
      asm: async (limit, cursor) => ({
        ...(await readers.asm(limit, cursor)),
        items: [],
      }),
    });
    expect(first.response.items).toEqual([]);
    expect(decodePeopleCursor(first.response.nextCursor)?.asm?.id).toBe("11");
    const second = await readPeoplePage(
      { ...options, cursor: first.response.nextCursor },
      readers
    );
    expect(second.response.items[0]?.id).toBe("12");
    expect(second.response.nextCursor).toBeNull();
  });

  test("a new follow beyond the hydration budget is checked on the next page", async () => {
    const people = makePeople("bluesky", 15);
    const readers = makeReaders([], people);
    const following = {
      ...options,
      followingOnly: true,
      newOnly: true,
      source: "bluesky",
    } as const;
    const filtered = {
      ...readers,
      bluesky: async (limit: number, offset: number) => {
        const page = await readers.bluesky(limit, offset);
        expect(limit).toBeLessThanOrEqual(12);
        return {
          ...page,
          items: page.items.filter((person) => person.id === "12"),
        };
      },
    };
    const first = await readPeoplePage(following, filtered);
    expect(first.response.items).toEqual([]);
    expect(decodePeopleCursor(first.response.nextCursor)?.bskyOffset).toBe(12);
    const next = await readPeoplePage(
      { ...following, cursor: first.response.nextCursor },
      filtered
    );
    expect(next.response.items.map(personKey)).toEqual(["bluesky:12"]);
    expect(next.response.nextCursor).toBeNull();
  });

  test("a rejected Bluesky read preserves ASM and isolates a failed rail", async () => {
    const asm = makePeople("asm", 2);
    const page = await readPeoplePage(
      { ...options, includeNewJoins: true },
      {
        ...makeReaders(asm, []),
        bluesky: failRead,
        newJoins: failRead,
      }
    );
    expect(page.status).toBe(200);
    expect(explorePeopleResponseSchema.parse(page.response)).toMatchObject({
      items: asm,
      newJoinsUnavailable: true,
      partial: true,
      unavailableSources: ["bluesky"],
    });
    expect(page.response.newJoins).toBeUndefined();
  });

  test("failed sources retry from their last cursor after the other side finishes", async () => {
    const readers = makeReaders(makePeople("asm", 13), []);
    const first = await readPeoplePage(options, {
      ...readers,
      bluesky: () =>
        Promise.resolve({
          done: false,
          nextPage: { cursor: "next", seen: ["first"] },
          items: [],
          nextOffset: 0,
          unavailable: false,
        }),
    });
    const partial = await readPeoplePage(
      { ...options, cursor: first.response.nextCursor },
      { ...readers, bluesky: failRead }
    );
    expect(decodePeopleCursor(partial.response.nextCursor)).toMatchObject({
      asmDone: true,
      bskyPage: { cursor: "next", seen: ["first"] },
    });
    const recovered = await readPeoplePage(
      { ...options, cursor: partial.response.nextCursor },
      {
        ...readers,
        bluesky: (limit, offset, page) => {
          expect(page?.cursor).toBe("next");
          return readers.bluesky(limit, offset);
        },
      }
    );
    expect(recovered.status).toBe(200);
    expect(recovered.response.nextCursor).toBeNull();
  });

  test("a failed rail alone does not mark the directory unavailable", async () => {
    const readers = makeReaders([], []);
    const params = { ...options, includeNewJoins: true };
    const empty = await readPeoplePage(params, readers);
    expect(empty.response.newJoins).toEqual([]);
    expect(empty.response.newJoinsUnavailable).toBeUndefined();
    const failed = await readPeoplePage(params, {
      ...readers,
      newJoins: failRead,
    });
    expect(failed.response.newJoinsUnavailable).toBe(true);
    expect(failed.response.partial).toBe(false);
    expect(failed.status).toBe(200);
  });

  test("failure of the only remaining source is retryable", async () => {
    const readers = makeReaders([], makePeople("bluesky", 30));
    const first = await readPeoplePage(options, readers);
    const next = await readPeoplePage(
      { ...options, cursor: first.response.nextCursor },
      { ...readers, bluesky: failRead }
    );
    expect(next.status).toBe(503);
    expect(next.response.unavailableSources).toEqual(["bluesky"]);
  });
});

test("three sources drain independently without dropping rows at tiny page sizes", async () => {
  const asm = makePeople("asm", 9);
  const bluesky = makePeople("bluesky", 8);
  const mastodon = makePeople("mastodon", 7);
  const readers = {
    ...makeReaders(asm, bluesky),
    mastodon: makeReaders([], mastodon).bluesky,
  };
  for (const limit of [1, 2, 3, 4, 7, 24]) {
    let cursor: string | null = null;
    const received: string[] = [];
    do {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each page supplies the next cursor.
      const page = await readPeoplePage(
        { ...options, limit, cursor, federated: true },
        readers
      );
      expect(page.response.items.length).toBeLessThanOrEqual(limit);
      received.push(...page.response.items.map(personKey));
      cursor = page.response.nextCursor;
      expect(received.length).toBeLessThanOrEqual(24);
    } while (cursor);
    expect(received.toSorted()).toEqual(
      [...asm, ...bluesky, ...mastodon].map(personKey).toSorted()
    );
  }
});
test("legacy and explicit People filters never read another network", async () => {
  const readers = makeReaders(makePeople("asm", 1), makePeople("bluesky", 1));
  const legacy = await readPeoplePage(options, {
    ...readers,
    mastodon: failRead,
  });
  expect(legacy.response.partial).toBe(false);
  expect(legacy.response.items.map(personKey)).toEqual(["asm:0", "bluesky:0"]);
  const only = await readPeoplePage(
    { ...options, source: "mastodon", federated: true },
    {
      ...readers,
      asm: failRead,
      bluesky: failRead,
      mastodon: makeReaders([], makePeople("mastodon", 2)).bluesky,
    }
  );
  expect(only.response.items.map(personKey)).toEqual([
    "mastodon:0",
    "mastodon:1",
  ]);
  expect(only.response.partial).toBe(false);
  const outage = await readPeoplePage(
    { ...options, federated: true },
    { ...readers, mastodon: failRead }
  );
  expect(outage.response.items.map(personKey)).toEqual(["asm:0", "bluesky:0"]);
  expect(outage.response.unavailableSources).toEqual(["mastodon"]);
});

test("a cold Mastodon inventory requests one head retry without delaying the primary directory", async () => {
  const readers = {
    ...makeReaders(makePeople("asm", 30), makePeople("bluesky", 20)),
    mastodon: () =>
      Promise.resolve({
        done: true,
        items: [],
        nextOffset: 0,
        unavailable: false,
        pending: true,
      }),
  };
  const params = { ...options, federated: true };
  const first = await readPeoplePage(params, readers);
  expect(first.response.items.length).toBeGreaterThan(0);
  expect(
    explorePeopleResponseSchema.parse(first.response).mastodonPending
  ).toBe(true);
  const next = await readPeoplePage(
    { ...params, cursor: first.response.nextCursor },
    readers
  );
  expect(next.response.mastodonPending).toBeUndefined();
  const legacy = await readPeoplePage(options, readers);
  expect(legacy.response.mastodonPending).toBeUndefined();
});
