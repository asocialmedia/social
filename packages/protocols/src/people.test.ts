import { describe, expect, test } from "bun:test";

import {
  decodePeopleCursor,
  encodePeopleCursor,
  explorePeopleResponseSchema,
  interleavePeople,
  isNewJoinerDate,
  joinedAgoLabel,
  NEW_JOINER_MS,
  personKey,
  updatePeopleFollow,
} from "./people";
import type { ExplorePerson } from "./people";

function makePerson(
  source: "asm" | "bluesky",
  id: string,
  overrides: Partial<ExplorePerson> = {}
): ExplorePerson {
  return {
    avatarUrl: null,
    bannerUrl: null,
    bio: null,
    displayName: `${source} ${id}`,
    followers: 10,
    following: false,
    handle: `${id}.example`,
    href: source === "asm" ? `/${id}` : `/network/bluesky/profile?actor=${id}`,
    id,
    isNew: false,
    joinedAt: null,
    source,
    ...overrides,
  };
}

describe("explore people helpers", () => {
  const now = Date.UTC(2026, 11, 28, 12, 0, 0);

  test("isNewJoinerDate respects 7-day boundary and invalid dates", () => {
    expect(isNewJoinerDate(null, now)).toBe(false);
    expect(isNewJoinerDate("not-a-date", now)).toBe(false);
    expect(isNewJoinerDate(new Date(now - 1000).toISOString(), now)).toBe(true);
    expect(
      isNewJoinerDate(new Date(now - NEW_JOINER_MS + 1000).toISOString(), now)
    ).toBe(true);
    expect(
      isNewJoinerDate(new Date(now - NEW_JOINER_MS).toISOString(), now)
    ).toBe(false);
    expect(isNewJoinerDate(new Date(now + 120_000).toISOString(), now)).toBe(
      false
    );
  });

  test("joinedAgoLabel formats compact human labels", () => {
    expect(joinedAgoLabel(null, now)).toBeNull();
    expect(joinedAgoLabel("bad", now)).toBeNull();
    expect(joinedAgoLabel(new Date(now - 20_000), now)).toBe("just now");
    expect(joinedAgoLabel(new Date(now - 12 * 60_000), now)).toBe("12m ago");
    expect(joinedAgoLabel(new Date(now - 5 * 3_600_000), now)).toBe("5h ago");
    expect(joinedAgoLabel(new Date(now - 3 * 86_400_000), now)).toBe("3d ago");
    expect(joinedAgoLabel(new Date(now - 65 * 86_400_000), now)).toBe(
      "2mo ago"
    );
    expect(joinedAgoLabel(new Date(now - 400 * 86_400_000), now)).toBe(
      "1y ago"
    );
  });

  test("cursor encode/decode round-trips and rejects malformed input", () => {
    const cursor = {
      asm: { aura: 42, id: "user-1" },
      asmDone: false,
      bskyDone: true,
      bskyOffset: 12,
    };
    const encoded = encodePeopleCursor(cursor);
    expect(decodePeopleCursor(encoded)).toEqual(cursor);
    expect(decodePeopleCursor(null)).toBeNull();
    expect(decodePeopleCursor("")).toBeNull();
    expect(decodePeopleCursor("%%%not-base64%%%")).toBeNull();
    expect(decodePeopleCursor("x".repeat(600))).toBeNull();
  });

  test("interleavePeople alternates sources and deduplicates by source:id", () => {
    const asm = [
      makePerson("asm", "1"),
      makePerson("asm", "2"),
      makePerson("asm", "1"),
    ];
    const bsky = [makePerson("bluesky", "1"), makePerson("bluesky", "b")];
    const mixed = interleavePeople(asm, bsky);
    expect(mixed.map(personKey)).toEqual([
      "asm:1",
      "bluesky:1",
      "asm:2",
      "bluesky:b",
    ]);
    expect(interleavePeople(asm, bsky, 2).map(personKey)).toEqual([
      "asm:1",
      "bluesky:1",
    ]);
  });

  test("follow changes replace only the matching cached record and can be rolled back", () => {
    const original = [makePerson("asm", "1"), makePerson("bluesky", "1")];
    const changed = updatePeopleFollow(original, "asm:1", {
      followers: 11,
      isFollowing: true,
    });
    expect(changed[0]?.following).toBe(true);
    expect(changed[0]?.followers).toBe(11);
    expect(original[0]?.following).toBe(false);
    expect(changed[1]).toBe(original[1]);
    expect(
      updatePeopleFollow(changed, "asm:1", {
        followers: 10,
        isFollowing: false,
      })
    ).toEqual(original);
    expect(
      updatePeopleFollow(changed, "asm:missing", {
        followers: 1,
        isFollowing: true,
      })
    ).toBe(changed);
  });

  test("explorePeopleResponseSchema validates complete and partial payloads", () => {
    const parsed = explorePeopleResponseSchema.parse({
      items: [
        makePerson("asm", "u1", { aura: 12 }),
        makePerson("bluesky", "did:plc:abc", { posts: 55 }),
      ],
      newJoins: [
        makePerson("asm", "u2", {
          isNew: true,
          joinedAt: new Date(now).toISOString(),
        }),
      ],
      newJoinsTotal: 1,
      nextCursor: encodePeopleCursor({ asmDone: true, bskyDone: true }),
      partial: true,
      unavailableSources: ["bluesky"],
    });
    expect(parsed.items).toHaveLength(2);
    expect(parsed.partial).toBe(true);
    expect(parsed.unavailableSources).toEqual(["bluesky"]);
  });
});

test("Mastodon people must use the canonical actor, local links and protected images", () => {
  const id = "https://mastodon.social/users/artist";
  const artist = {
    ...makePerson("bluesky", id),
    source: "mastodon",
    handle: "artist@mastodon.social",
    href: `/network/mastodon/profile?actor=${  encodeURIComponent(id)}`,
  };
  const valid = (patch: Partial<ExplorePerson>) =>
    explorePeopleResponseSchema.safeParse({
      items: [{ ...artist, ...patch }],
      nextCursor: null,
      partial: false,
      unavailableSources: [],
    }).success;
  expect(valid({})).toBe(true);
  for (const patch of [
    { source: "bluesky" },
    { href: "https://mastodon.social/@artist" },
    { handle: "artist@mastodon.online" },
    { id: "did:plc:other" },
    { avatarUrl: "https://mastodon.social/example.png" },
  ] as const) {
    expect(valid(patch)).toBe(false);
  }
});
