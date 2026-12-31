import { describe, expect, test } from "bun:test";

import { redirectSystemPath } from "@/app/+native-intent";

import { externalPostTarget, externalProfileTarget } from "./external-target";

const redirect = (path: string) => redirectSystemPath({ initial: true, path });

describe("system link redirect", () => {
  test("coming soon remains in app", () => {
    expect(redirect("https://asocialmedia.cc/soon")).toBe("/soon");
  });
  test("unmapped links land on home, never on the notifications list", () => {
    expect(redirect("https://asocialmedia.cc/missing/path")).toBe("/");

    expect(redirect("https://attacker.test/posts/1")).toBe("/");
  });

  test("community chat and video links reach their screens", () => {
    expect(redirect("https://asocialmedia.cc/a/code/chat/general")).toBe(
      "/a/code/chat/general"
    );
    expect(redirect("https://asocialmedia.cc/watch/p1/m1")).toBe(
      "/posts/p1/media/0?mediaId=m1"
    );
  });

  test("About opens the public document instead of a profile", () => {
    expect(redirect("https://asocialmedia.cc/about/")).toBe("/legal/about");
    expect(redirect("asocialmedia://about")).toBe("/legal/about");
  });

  test("auth links still win over network paths", () => {
    expect(redirect("/two-factor")).toBe("/login");
  });
});

const blueskyPost = encodeURIComponent(
  "at://did:plc:reader/app.bsky.feed.post/123"
);
const mastodonActor = "https://mastodon.social/users/reader";
const mastodonPost = encodeURIComponent(`${mastodonActor}/statuses/42`);

test.each([
  "external-media",
  "external-media?index=2",
  "external-media?uri=bad",
  `external-media?uri=${blueskyPost}&uri=${mastodonPost}`,
  `external-media?uri=${mastodonPost}&index=4`,
  `external-media?uri=${blueskyPost}&index=-1`,
  `external-media?uri=${blueskyPost}&index=8`,
  `external-media?uri=${blueskyPost}&index=0&index=1`,
  "external-post",
  "external-post?uri=at://did:plc:reader/app.bsky.feed.like/123",
  `external-post?uri=${blueskyPost}&uri=${blueskyPost}`,
  "external-profile",
  "external-profile?actor=bad",
  "external-profile?actor=https://127.0.0.1/users/reader",
  "external-profile?actor=reader.test&actor=reader.test",
  `network/bluesky?uri=${blueskyPost}&uri=${blueskyPost}`,
  `network/bluesky?uri=${blueskyPost}&media=`,
  `network/bluesky?uri=${blueskyPost}&media=0&media=0`,
  `network/mastodon?uri=${mastodonPost}&media=1&media=2`,
  `network/mastodon?uri=${blueskyPost}`,
  `network/bluesky/profile?actor=${encodeURIComponent(mastodonActor)}`,
  "network/bluesky/profile?actor=reader.test&actor=second.test",
  `network/mastodon/profile?actor=${encodeURIComponent(mastodonActor)}&actor=x`,
])("invalid or ambiguous target returns to Home for %s", (path) => {
  expect(redirect(`asocialmedia://${path}`)).toBe("/");
});

test("valid external links preserve provider, selected media, discussion and actor", () => {
  for (const path of [
    `/external-media?uri=${blueskyPost}`,
    `/external-media?uri=${mastodonPost}&index=3`,
    `/external-post?uri=${blueskyPost}&comment=123`,
    "/external-profile?actor=reader.test",
    "/external-profile?actor=did%3Aweb%3Areader.test",
  ]) {
    expect(redirect(`asocialmedia://${path.slice(1)}`)).toBe(path);
  }
  expect(redirect(`/network/bluesky?uri=${blueskyPost}&media=7`)).toBe(
    `/external-media?index=7&uri=${blueskyPost}`
  );
  expect(redirect("/network/bluesky/profile?actor=reader.test")).toBe(
    "/external-profile?actor=reader.test"
  );
});

test("legacy library links open bookmarks without carrying arbitrary query values", () => {
  expect(redirect("/external-library")).toBe("/bookmarks");
  expect(redirect("/external-library?tab=one&tab=two&actor=x")).toBe(
    "/bookmarks"
  );
});

test("restored Expo parameters reject arrays before opening a screen", () => {
  const uri = decodeURIComponent(blueskyPost);
  expect(externalPostTarget([uri])).toBeNull();
  expect(externalPostTarget(uri, ["1", "2"])).toBeNull();
  expect(externalProfileTarget([mastodonActor])).toBeNull();
  expect(externalPostTarget(uri, "0")).toEqual({
    pathname: "/external-media",
    params: { uri, index: "0" },
  });
  expect(externalProfileTarget(mastodonActor)).toEqual({
    pathname: "/external-profile",
    params: { actor: mastodonActor },
  });
});
