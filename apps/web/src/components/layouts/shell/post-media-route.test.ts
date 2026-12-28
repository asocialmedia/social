import { expect, test } from "bun:test";

import { getPostMediaPath, getPostPath } from "@/lib/posts/post-url";

import { appChoiceLink } from "./app-choice-link";
import { isPostMediaRoute } from "./post-media-route";

const origin = "https://asocialmedia.cc";
function standalone(path: string) {
  const url = new URL(path, origin);
  return isPostMediaRoute(url.pathname, url.searchParams);
}

test("every post viewer hides the feed shell and guest banner only on its media route", () => {
  const mastodon = "https://mastodon.online/users/reader/statuses/42";
  const bluesky = "at://did:plc:reader/app.bsky.feed.post/abc";
  for (const post of [
    { id: "12345678" },
    { id: "12345678", community: { slug: "garden" } },
    { id: bluesky, external: { id: bluesky } },
    { id: mastodon, external: { id: mastodon } },
  ]) {
    expect(standalone(getPostPath(post))).toBe(false);
    expect(standalone(getPostMediaPath(post, 0))).toBe(true);
    expect(standalone(getPostMediaPath(post, 1))).toBe(true);
  }
  expect(standalone("/network/mastodon/profile?media=1")).toBe(false);
  expect(standalone("/network/bluesky/following?media=0")).toBe(false);
  expect(standalone("/posts/12345678/media/abc")).toBe(false);
  expect(standalone("/settings?media=1")).toBe(false);
});

test("Mastodon app handoff keeps the exact post and attachment index", () => {
  const id = "https://mastodon.online/users/reader/statuses/42";
  const path = getPostMediaPath({ id, external: { id } }, 1);
  const link = appChoiceLink(new URL(`${path}&token=private`, origin));
  expect(link).toStartWith(
    `intent://asocialmedia.cc/open-app/network/mastodon?uri=${encodeURIComponent(id)}&media=1#Intent;`
  );
  expect(link).not.toContain("private");
});
