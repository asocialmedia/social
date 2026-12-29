import { describe, expect, test } from "bun:test";

import {
  communityChatHref,
  communityFeedViewHref,
  communityRouteSelection,
  defaultCommunityChatChannel,
  communityPostsHref,
  communitySectionScope,
  rememberCommunityChatHref,
  rememberCommunityPostsHref,
} from "./community-section-links";

describe("community section links", () => {
  test("posts href is the community root until a filtered visit is remembered", () => {
    expect(communityPostsHref("hopper", "hackers")).toBe("/a/hackers");
    rememberCommunityPostsHref("ada", "hackers", "/a/hackers?sort=top&media=1");
    expect(communityPostsHref("ada", "hackers")).toBe(
      "/a/hackers?sort=top&media=1"
    );
    // A bare root never overwrites the remembered filtered href from the
    // chat side: the chat screen only ever remembers chat hrefs.
    expect(communityPostsHref(undefined, "hackers")).toBe("/a/hackers");
  });

  test("drawer views preserve the scoped sort and other filters across a chat round trip", () => {
    rememberCommunityPostsHref(
      "sam",
      "art",
      "/a/art?sort=top&type=videos&range=week&q=red%20%26%20blue"
    );
    const href = communityFeedViewHref("sam", "art", "images");
    const params = Object.fromEntries(new URLSearchParams(href.split("?")[1]));
    expect(communityRouteSelection(params)).toMatchObject({
      type: "images",
      range: "week",
      sort: "top",
      query: "red & blue",
    });
    expect(communityFeedViewHref("sam", "art", "all")).not.toContain("type=");
    expect(communityFeedViewHref("other", "art", "links")).toBe(
      "/a/art?type=links"
    );
    expect(
      communityRouteSelection({ type: ["unknown"], sort: "popular" })
    ).toMatchObject({ type: "all", sort: "new" });
  });

  test("chat href prefers the channel, then memory, then the chat index", () => {
    expect(communityChatHref("grace", "hackers")).toBe("/a/hackers/chat");
    expect(communityChatHref("grace", "hackers", "general")).toBe(
      "/a/hackers/chat/general"
    );
    rememberCommunityChatHref("grace", "hackers", "/a/hackers/chat/general");
    expect(communityChatHref("grace", "hackers")).toBe(
      "/a/hackers/chat/general"
    );
  });

  test("scopes isolate viewers so accounts never share return destinations", () => {
    rememberCommunityChatHref("ada", "solar", "/a/solar/chat/alpha");
    expect(communityChatHref("grace", "solar")).toBe("/a/solar/chat");
    expect(communityChatHref("ada", "solar")).toBe("/a/solar/chat/alpha");
    expect(communitySectionScope("ada", "solar")).not.toBe(
      communitySectionScope("grace", "solar")
    );
    expect(communitySectionScope(undefined, "solar")).toBe(
      JSON.stringify(["guest", "solar"])
    );
  });

  test("scopes stay bounded like web's store", () => {
    for (let index = 0; index < 40; index += 1) {
      rememberCommunityChatHref(
        `viewer-${index}`,
        "overflow",
        `/a/overflow/chat/c${index}`
      );
    }
    // The earliest scopes fall out; the latest ones survive.
    expect(communityChatHref("viewer-0", "overflow")).toBe("/a/overflow/chat");
    expect(communityChatHref("viewer-39", "overflow")).toBe(
      "/a/overflow/chat/c39"
    );
  });
});

test("chat opens general, falls back to the first accessible channel and handles empty lists", () => {
  const rooms = [{ slug: "announcements" }, { slug: "general" }];
  expect(defaultCommunityChatChannel(rooms)).toBe(rooms[1]);
  expect(defaultCommunityChatChannel(rooms.slice(0, 1))).toBe(rooms[0]);
  expect(defaultCommunityChatChannel([])).toBeUndefined();
});
