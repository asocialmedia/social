import { describe, expect, test } from "bun:test";

import type { ExternalAuthor } from "@asm/protocols/contracts";

import {
  escapeIlikePattern,
  isExplicitBlueskyAuthor,
  mergeBlueskyCandidates,
  matchesPeopleQuery,
  takeBlueskyCandidates,
} from "./explore-people-utils";

function makeAuthor(overrides: Partial<ExternalAuthor> = {}): ExternalAuthor {
  return {
    displayName: "Hana Sato",
    handle: "hana.bsky.social",
    id: "did:plc:hana",
    labels: [],
    source: "bluesky",
    upstreamCounts: { followers: 100, posts: 25 },
    url: "https://bsky.app/profile/did:plc:hana",
    ...overrides,
  };
}

describe("explore people server helpers", () => {
  test("matches a hydrated bio even when stored profile fields do not match", () => {
    expect(matchesPeopleQuery(makeAuthor(), "artist")).toBe(false);
    expect(
      matchesPeopleQuery(makeAuthor({ description: "Visual Artist" }), "artist")
    ).toBe(true);
  });

  test("losing suggestions between pages does not skip inventory authors", () => {
    const candidates = Array.from({ length: 26 }, (_, index) => ({
      author: makeAuthor({ id: String(index) }),
    }));
    const first = takeBlueskyCandidates(candidates, 12);
    const inventory = candidates.slice(6);
    const second = takeBlueskyCandidates(inventory, 12, first.seen);
    const third = takeBlueskyCandidates(inventory, 12, second.seen);
    expect([...first.items, ...second.items, ...third.items]).toEqual(
      candidates
    );
    expect(second.exhausted).toBe(false);
    expect(third.exhausted).toBe(true);
  });

  test("escapeIlikePattern escapes wildcards and backslashes", () => {
    expect(escapeIlikePattern("alice")).toBe("%alice%");
    expect(escapeIlikePattern("100%_a\\b")).toBe("%100\\%\\_a\\\\b%");
  });

  test("inventory enriches suggestions without changing their rank or dropping safety labels", () => {
    const createdAt = "2026-12-27T00:00:00Z";
    const first = makeAuthor({ upstreamCounts: { followers: 42 } });
    const merged = mergeBlueskyCandidates([
      { author: first, reason: "From your network" },
      { author: makeAuthor({ id: "did:plc:other" }) },
      {
        author: makeAuthor({
          createdAt,
          labels: ["nsfw"],
          description: "Hello",
        }),
      },
    ]);
    expect(merged.map(({ author }) => author.id)).toEqual([
      first.id,
      "did:plc:other",
    ]);
    expect(merged[0]).toMatchObject({
      author: {
        createdAt,
        description: "Hello",
        labels: ["nsfw"],
        upstreamCounts: { followers: 42, posts: 25 },
      },
      reason: "From your network",
    });
    expect(first.createdAt).toBeUndefined();
  });

  test("isExplicitBlueskyAuthor flags explicit labels and text", () => {
    expect(isExplicitBlueskyAuthor(makeAuthor())).toBe(false);
    expect(isExplicitBlueskyAuthor(makeAuthor({ labels: ["nsfw"] }))).toBe(
      true
    );
    expect(
      isExplicitBlueskyAuthor(makeAuthor({ description: "18+ #nsfw account" }))
    ).toBe(true);
  });
});
