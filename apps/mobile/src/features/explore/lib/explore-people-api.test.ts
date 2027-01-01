import { describe, expect, test } from "bun:test";

import type { ExplorePerson } from "@asm/protocols/discovery";

import {
  applyPendingFollows,
  explorePeopleFetchMode,
  nextPeopleCursor,
  reconcilePeoplePage,
  followWriteKey,
  buildExplorePeoplePath,
  ExplorePeopleApiError,
  externalFollowErrorMessage,
  fetchExplorePeoplePage,
  mergePeoplePages,
  mutateExternalFollow,
} from "./explore-people-api";

function makePerson(
  source: "asm" | "bluesky",
  id: string,
  overrides: Partial<ExplorePerson> = {}
): ExplorePerson {
  return {
    avatarUrl: null,
    bannerUrl: null,
    bio: null,
    displayName: `Person ${id}`,
    followers: 5,
    following: false,
    handle: `user${id}`,
    href:
      source === "asm" ? `/user${id}` : `/network/bluesky/profile?actor=${id}`,
    id,
    isNew: false,
    joinedAt: null,
    source,
    ...overrides,
  };
}

function mockFetch(fn: () => Promise<Response>): typeof fetch {
  return Object.assign(fn, { preconnect: fetch.preconnect });
}

describe("explore people native api", () => {
  test("buildExplorePeoplePath includes active filters and omits empty ones", () => {
    expect(
      buildExplorePeoplePath({
        followingOnly: false,
        newOnly: false,
        query: "   ",
        source: "all",
      })
    ).toBe("/api/explore/people?federated=1&limit=24&source=all");

    const path = buildExplorePeoplePath({
      cursor: "abc123",
      followingOnly: true,
      includeNewJoins: true,
      limit: 12,
      newOnly: true,
      query: "  hana  ",
      source: "bluesky",
    });
    expect(path).toBe(
      "/api/explore/people?federated=1&limit=12&source=bluesky&q=hana&newOnly=1&followingOnly=1&includeNewJoins=1&cursor=abc123"
    );
  });

  test("rollback reveals refreshed counts and leaves concurrent writes intact", () => {
    const asm = makePerson("asm", "a", { followers: 25 });
    const bluesky = makePerson("bluesky", "b");
    const rows = [asm, bluesky];
    const first = followWriteKey("viewer", asm);
    const second = followWriteKey("viewer", bluesky);
    const pending = new Map([
      [first, true],
      [second, true],
    ]);
    expect(applyPendingFollows(rows, pending, "viewer")[0]?.followers).toBe(26);
    pending.delete(first);
    const result = applyPendingFollows(rows, pending, "viewer");
    expect(result[0]).toEqual(rows[0]);
    expect(result[1]).toMatchObject({ following: true, followers: 5 });
    expect(applyPendingFollows(rows, pending, "other")).toEqual(rows);
  });

  test("a page started before a follow preserves committed state and upstream counts", () => {
    const rows = [
      makePerson("asm", "a"),
      makePerson("bluesky", "b", { followers: 25 }),
    ];
    const write = { followers: 6, isFollowing: true };
    const result = reconcilePeoplePage(
      rows,
      new Map([
        ["asm:a", write],
        ["bluesky:b", write],
      ])
    );
    expect(result[0]).toMatchObject({ following: true, followers: 6 });
    expect(result[1]).toMatchObject({ following: true, followers: 25 });
  });

  test("mergePeoplePages deduplicates strictly by source:id", () => {
    const merged = mergePeoplePages(
      [makePerson("asm", "1"), makePerson("bluesky", "1")],
      [
        makePerson("asm", "1", { displayName: "Updated" }),
        makePerson("asm", "2"),
      ]
    );
    expect(merged.map((p) => `${p.source}:${p.id}`)).toEqual([
      "asm:1",
      "bluesky:1",
      "asm:2",
    ]);
    expect(merged[0]?.displayName).toBe("Person 1");
  });

  test("the deadline includes a stalled response body", async () => {
    const stream = new ReadableStream<Uint8Array>();
    await expect(
      fetchExplorePeoplePage(
        { followingOnly: false, newOnly: false, query: "", source: "all" },
        {
          apiBase: "https://example.test",
          timeoutMs: 15,
          baseFetch: mockFetch(() => Promise.resolve(new Response(stream))),
        }
      )
    ).rejects.toMatchObject({ name: "RequestTimeoutError" });
  });

  test("fetchExplorePeoplePage validates payloads and surfaces typed errors", async () => {
    const page = await fetchExplorePeoplePage(
      { followingOnly: false, newOnly: false, query: "", source: "all" },
      {
        apiBase: "https://example.test",
        baseFetch: mockFetch(() =>
          Promise.resolve(
            Response.json({
              items: [makePerson("asm", "1")],
              nextCursor: null,
              partial: false,
              unavailableSources: [],
            })
          )
        ),
      }
    );
    expect(page.items).toHaveLength(1);

    await expect(
      fetchExplorePeoplePage(
        { followingOnly: false, newOnly: false, query: "", source: "all" },
        {
          apiBase: "https://example.test",
          baseFetch: mockFetch(() =>
            Promise.resolve(
              Response.json({ error: "rate_limited" }, { status: 429 })
            )
          ),
        }
      )
    ).rejects.toMatchObject({
      code: "rate_limited",
      name: "ExplorePeopleApiError",
      status: 429,
    });
  });

  test("mutateExternalFollow maps known server error codes", async () => {
    expect(externalFollowErrorMessage("follow_limit")).toContain(
      "100 external"
    );
    await expect(
      mutateExternalFollow({ id: "did:plc:abc", source: "bluesky" }, true, {
        apiBase: "https://example.test",
        baseFetch: mockFetch(() =>
          Promise.resolve(
            Response.json({ error: "author_blocked" }, { status: 403 })
          )
        ),
      })
    ).rejects.toBeInstanceOf(ExplorePeopleApiError);
  });
});

test("Mastodon follows use only the local Mastodon endpoint with a canonical actor", async () => {
  const actor = "https://mastodon.social/users/team";
  const result = await mutateExternalFollow(
    { id: actor, source: "mastodon" },
    true,
    {
      apiBase: "https://example.test",
      baseFetch: Object.assign(
        (
          url: Parameters<typeof fetch>[0],
          init?: Parameters<typeof fetch>[1]
        ) => {
          expect(String(url)).toBe(
            "https://example.test/api/protocols/mastodon/follows"
          );
          expect(init?.method).toBe("POST");
          expect(init?.body).toBe(JSON.stringify({ active: true, actor }));
          return Promise.resolve(Response.json({ following: true }));
        },
        { preconnect: fetch.preconnect }
      ),
    }
  );
  expect(result.following).toBe(true);
});

test("explorePeopleFetchMode preserves loaded People rows on refocus and refreshes in place on remote follow changes", () => {
  expect(
    explorePeopleFetchMode({
      loadedKey: null,
      nextKey: "all",
      remoteChanged: false,
    })
  ).toBe("initial");
  expect(
    explorePeopleFetchMode({
      loadedKey: "all",
      nextKey: "bluesky",
      remoteChanged: false,
    })
  ).toBe("initial");
  expect(
    explorePeopleFetchMode({
      loadedKey: "all",
      nextKey: "all",
      remoteChanged: false,
    })
  ).toBe("skip");
  expect(
    explorePeopleFetchMode({
      loadedKey: "all",
      nextKey: "all",
      remoteChanged: true,
    })
  ).toBe("refresh");
});

test("nextPeopleCursor stops pagination when a server repeats the requested cursor", () => {
  expect(nextPeopleCursor("cursor-1", "cursor-1")).toBeNull();
  expect(nextPeopleCursor("cursor-1", null)).toBeNull();
  expect(nextPeopleCursor("cursor-1", "cursor-2")).toBe("cursor-2");
  expect(nextPeopleCursor(null, "cursor-1")).toBe("cursor-1");
});
