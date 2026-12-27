import { describe, expect, test } from "bun:test";

import type { ExternalAuthor } from "@asm/protocols/contracts";

import {
  escapeIlikePattern,
  isExplicitBlueskyAuthor,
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
  test("escapeIlikePattern escapes wildcards and backslashes", () => {
    expect(escapeIlikePattern("alice")).toBe("%alice%");
    expect(escapeIlikePattern("100%_a\\b")).toBe("%100\\%\\_a\\\\b%");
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
