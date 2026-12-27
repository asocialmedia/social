import { describe, expect, test } from "bun:test";

import type { ExplorePerson } from "@asm/protocols/discovery";

import {
  buildExplorePeoplePath,
  ExplorePeopleApiError,
  externalFollowErrorMessage,
  fetchExplorePeoplePage,
  mergePeoplePages,
  mutateBlueskyFollow,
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
    ).toBe("/api/explore/people?limit=24&source=all");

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
      "/api/explore/people?limit=12&source=bluesky&q=hana&newOnly=1&followingOnly=1&includeNewJoins=1&cursor=abc123"
    );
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

  test("mutateBlueskyFollow maps known server error codes", async () => {
    expect(externalFollowErrorMessage("follow_limit")).toContain("100 Bluesky");
    await expect(
      mutateBlueskyFollow("did:plc:abc", true, {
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
